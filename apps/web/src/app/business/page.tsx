import type { Metadata } from 'next';

import { BUSINESS_APPLY_HREF, BUSINESS_PAGE_HREF } from '@/app/_components/businessLinks';
import { getServerLocale, getT } from '@/app/_components/i18n/server';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { PRICING_PATH } from '@/lib/billing/billingLinks';
import { readPublicPlanCatalog } from '@/lib/billing/publicCatalog';
import { getPublicSiteOrigin } from '@/lib/siteOrigin';
import { socialPreview } from '@/lib/socialPreview';
import { SUPPORT_WHATSAPP_NUMBER, SUPPORT_WHATSAPP_URL } from '@/lib/support';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    const title = t('forBusiness.meta.title');
    const description = t('forBusiness.meta.description');
    const url = `${getPublicSiteOrigin()}${BUSINESS_PAGE_HREF}`;
    return { title, description, alternates: { canonical: url }, openGraph: socialPreview({ title, description, url }) };
}

/** Phone screenshots in public/for-business/<language>, taken by e2e/for-business-shots.spec.ts from made-up data. */
const SHOT = { width: 780, height: 1320 };

function Shot({ src, alt, eager = false }: { src: string; alt: string; eager?: boolean }) {
    return (
        // eslint-disable-next-line @next/next/no-img-element -- ready-made WebP files: the paid image optimizer has nothing to do
        <img
            src={src}
            alt={alt}
            width={SHOT.width}
            height={SHOT.height}
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            className="h-auto w-full rounded-[var(--radius-sheet)] border border-[var(--border-default)] bg-[var(--surface-card)]"
        />
    );
}

/**
 * «Для бизнеса»: what Kelchi gives to somebody who takes clients by appointment, how it looks, how to start and whom to
 * ask (docs/OUTSIDE_REVIEW_2026-12-23.md). Every public «Подключить бизнес» leads here, the button here opens the
 * application. Only what works today is promised: no e-mail, WhatsApp or push reminders (docs/AUDIT_2026-12-21.md U12,
 * U13). The price follows billing_settings.launched_at, as on /pricing.
 */
export default async function ForBusinessPage() {
    const locale = await getServerLocale();
    const t = getT(locale);
    const catalog = await readPublicPlanCatalog();
    const shot = (name: 'time' | 'day' | 'client' | 'shift') => `/for-business/${locale}/${name}.webp`;
    const askHref = `${SUPPORT_WHATSAPP_URL}?text=${encodeURIComponent(t('forBusiness.askText'))}`;
    const price = !catalog
        ? null
        : catalog.launched
            ? t('forBusiness.price.trial').replace('{days}', String(catalog.trialDays))
            : t('forBusiness.price.free');
    const benefits = [
        [t('forBusiness.benefits.booking.title'), t('forBusiness.benefits.booking.text')],
        [t('forBusiness.benefits.changes.title'), t('forBusiness.benefits.changes.text')],
        [t('forBusiness.benefits.order.title'), t('forBusiness.benefits.order.text')],
    ];
    const shots = [
        ['day', t('forBusiness.screens.day'), t('forBusiness.screens.dayAlt')],
        ['client', t('forBusiness.screens.client'), t('forBusiness.screens.clientAlt')],
        ['shift', t('forBusiness.screens.shift'), t('forBusiness.screens.shiftAlt')],
    ] as const;
    const steps = [
        [t('forBusiness.steps.apply.title'), t('forBusiness.steps.apply.text')],
        [t('forBusiness.steps.answer.title'), t('forBusiness.steps.answer.text')],
        [t('forBusiness.steps.fill.title'), t('forBusiness.steps.fill.text')],
    ];
    const faq = [
        ...(catalog ? [[t('forBusiness.faq.priceQ'), catalog.launched ? t('forBusiness.faq.pricePlans') : t('forBusiness.faq.priceFree')]] : []),
        [t('forBusiness.faq.soloQ'), t('forBusiness.faq.soloA')],
        [t('forBusiness.faq.callsQ'), t('forBusiness.faq.callsA')],
        [t('forBusiness.faq.walkInQ'), t('forBusiness.faq.walkInA')],
        [t('forBusiness.faq.importQ'), t('forBusiness.faq.importA')],
        [t('forBusiness.faq.dataQ'), t('forBusiness.faq.dataA')],
    ];
    const actions = (
        <div className="flex flex-col gap-3 sm:flex-row">
            <Link href={BUSINESS_APPLY_HREF} className={buttonStyles({ size: 'lg' })}>{t('forBusiness.apply')}</Link>
            <a href={askHref} target="_blank" rel="noopener noreferrer" className={buttonStyles({ variant: 'secondary', size: 'lg' })}>{t('forBusiness.ask')}</a>
        </div>
    );

    return (
        <div className="px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
            <div className="mx-auto max-w-5xl space-y-12 sm:space-y-16">
                <section className="grid items-center gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-16">
                    <div>
                        <h1 className="type-page-title text-[var(--text-primary)]">{t('forBusiness.title')}</h1>
                        <p className="type-body mt-4 text-[var(--text-secondary)]">{t('forBusiness.lead')}</p>
                        <div className="mt-6">{actions}</div>
                        <p className="type-caption mt-4 text-[var(--text-secondary)]" data-testid="for-business-price">
                            {price ? <>{price}{' '}</> : null}
                            <Link href={PRICING_PATH} className="font-medium text-[var(--text-primary)] underline underline-offset-4">{t('forBusiness.price.plans')}</Link>
                        </p>
                    </div>
                    <figure className="mx-auto w-full max-w-[18rem] lg:max-w-none">
                        <Shot src={shot('time')} alt={t('forBusiness.screens.timeAlt')} eager />
                        <figcaption className="type-caption mt-3 text-center text-[var(--text-secondary)]">{t('forBusiness.screens.time')}</figcaption>
                    </figure>
                </section>

                <section aria-labelledby="for-business-benefits">
                    <h2 id="for-business-benefits" className="type-section-title text-[var(--text-primary)]">{t('forBusiness.benefits.title')}</h2>
                    <ul className="mt-5 grid gap-6 sm:grid-cols-3 sm:gap-8">
                        {benefits.map(([title, text]) => (
                            <li key={title} className="border-t border-[var(--border-default)] pt-4">
                                <h3 className="font-semibold text-[var(--text-primary)]">{title}</h3>
                                <p className="type-body mt-1 text-[var(--text-secondary)]">{text}</p>
                            </li>
                        ))}
                    </ul>
                </section>

                <section aria-labelledby="for-business-screens">
                    <h2 id="for-business-screens" className="type-section-title text-[var(--text-primary)]">{t('forBusiness.screens.title')}</h2>
                    <ul
                        aria-labelledby="for-business-screens"
                        tabIndex={0}
                        className="-mx-4 mt-5 flex snap-x gap-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-3 sm:gap-8 sm:overflow-visible sm:px-0"
                    >
                        {shots.map(([name, caption, alt]) => (
                            <li key={name} className="w-[78%] max-w-[18rem] shrink-0 snap-center sm:w-auto sm:max-w-none">
                                <figure>
                                    <Shot src={shot(name)} alt={alt} />
                                    <figcaption className="type-caption mt-3 text-[var(--text-secondary)]">{caption}</figcaption>
                                </figure>
                            </li>
                        ))}
                    </ul>
                    <p className="type-caption mt-4 text-[var(--text-muted)]">{t('forBusiness.screens.note')}</p>
                </section>

                <section aria-labelledby="for-business-steps">
                    <h2 id="for-business-steps" className="type-section-title text-[var(--text-primary)]">{t('forBusiness.steps.title')}</h2>
                    <ol className="mt-5 grid gap-6 sm:grid-cols-3 sm:gap-8">
                        {steps.map(([title, text], index) => (
                            <li key={title} className="flex gap-3 sm:block">
                                <span aria-hidden="true" className="kz-type-title w-6 shrink-0 text-[var(--text-muted)] sm:block">{index + 1}</span>
                                <div className="sm:mt-2">
                                    <h3 className="font-semibold text-[var(--text-primary)]">{title}</h3>
                                    <p className="type-body mt-1 text-[var(--text-secondary)]">{text}</p>
                                </div>
                            </li>
                        ))}
                    </ol>
                </section>

                <section aria-labelledby="for-business-faq" className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 sm:p-8">
                    <h2 id="for-business-faq" className="type-section-title text-[var(--text-primary)]">{t('forBusiness.faq.title')}</h2>
                    <dl className="mt-4 space-y-5">
                        {faq.map(([question, answer]) => (
                            <div key={question}>
                                <dt className="font-medium text-[var(--text-primary)]">{question}</dt>
                                <dd className="type-body mt-1 text-[var(--text-secondary)]">{answer}</dd>
                            </div>
                        ))}
                    </dl>
                </section>

                <section aria-labelledby="for-business-final">
                    <h2 id="for-business-final" className="type-section-title text-[var(--text-primary)]">{t('forBusiness.final.title')}</h2>
                    <p className="type-body mb-5 mt-1 text-[var(--text-secondary)]">
                        {t('forBusiness.final.text')}{' '}
                        <a href={askHref} target="_blank" rel="noopener noreferrer" className="whitespace-nowrap font-medium text-[var(--text-primary)] underline underline-offset-4">{SUPPORT_WHATSAPP_NUMBER}</a>
                    </p>
                    {actions}
                </section>
            </div>
        </div>
    );
}
