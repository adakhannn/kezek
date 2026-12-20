'use client';

import { clsx } from 'clsx';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { CycleToggle, PAID_FEATURES, yearGiftMonths } from '@/components/billing/PlanCards';
import { limitText } from '@/lib/billing/aiQuotaText';
import { formatSom, planDisplayName } from '@/lib/billing/billingFormat';
import type { BillingCatalogPlan, BillingCycle } from '@/lib/billing/billingTypes';
import { featureLabel } from '@/lib/billing/planUpgrade';

/** New features a card lists; the rest is in the comparison (the card stays at 4–5 lines on a phone). */
const CARD_FEATURES = 3;

function Mark({ included, label }: { included: boolean; label: string }) {
    return (
        <span role="img" aria-label={label} className={clsx('shrink-0 font-semibold', included ? 'text-[var(--status-success)]' : 'text-[var(--text-muted)]')}>
            {included ? '✓' : '—'}
        </span>
    );
}

/**
 * The public catalog (/pricing): short cards (limits and what a plan adds to the previous one) and the full
 * comparison behind «Сравнить тарифы». Before launch the prices read «после периода запуска». Read-only: the
 * dashboard chooses a plan with PlanCards. WhatsApp, e-mail and the AI quotas are not offered here until they work
 * (docs/AUDIT_2026-12-21.md U12, P23).
 */
export function PricingPlans({ plans, launched }: { plans: BillingCatalogPlan[]; launched: boolean }) {
    const { t, locale } = useLanguage();
    const [cycle, setCycle] = useState<BillingCycle>('month');
    const included = t('pricing.compare.included', 'Входит');
    const notIncluded = t('pricing.compare.notIncluded', 'Не входит');
    const baseRows = [
        t('pricing.compare.booking', 'Онлайн-запись, календарь, услуги, смены'),
        t('pricing.compare.notifications', 'Уведомления в Telegram и в приложении'),
        t('pricing.compare.analytics', 'Сводка за день и месяц'),
    ];

    return (
        <div className="space-y-5">
            <div className="flex justify-center"><CycleToggle cycle={cycle} onChange={setCycle} /></div>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" data-testid="plan-cards">
                {plans.map((plan, index) => {
                    const price = cycle === 'year' ? plan.price_year_som : plan.price_month_som;
                    const previous = index > 0 ? plans[index - 1] : null;
                    const added = PAID_FEATURES.filter(feature => plan.features.includes(feature) && !previous?.features.includes(feature));
                    const period = cycle === 'year' ? t('billing.plans.perYear', 'за год') : t('billing.plans.perMonth', 'в месяц');
                    return (
                        <section key={plan.code} data-testid={`plan-card-${plan.code}`} className="flex flex-col rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5">
                            <h3 className="type-section-title text-[var(--text-primary)]">{planDisplayName(plan, locale)}</h3>
                            <p className="mt-2 text-2xl font-bold text-[var(--text-primary)]">
                                {price === 0 ? t('billing.plans.free', 'Бесплатно') : formatSom(price, locale, t)}
                            </p>
                            <p className="type-caption text-[var(--text-muted)]">
                                {price === 0 ? t('billing.plans.forever', 'навсегда')
                                    : launched ? period : t('pricing.card.afterLaunch', '{period}, после периода запуска').replace('{period}', period)}
                            </p>
                            {cycle === 'year' && yearGiftMonths(plan) > 0 ? (
                                <p className="type-caption font-medium text-[var(--status-success)]">
                                    {t('billing.plans.yearGift', 'Месяцев в подарок: {months}').replace('{months}', String(yearGiftMonths(plan)))}
                                </p>
                            ) : null}
                            <ul className="type-body mt-4 space-y-1.5 text-[var(--text-secondary)]">
                                <li>{t('billing.plans.staff').replace('{value}', limitText(plan.max_active_staff, t, locale))}</li>
                                <li>{t('billing.plans.branches').replace('{value}', limitText(plan.max_branches, t, locale))}</li>
                            </ul>
                            {previous ? (
                                <p className="type-caption mt-3 border-t border-[var(--border-subtle)] pt-3 text-[var(--text-muted)]">
                                    {t('pricing.card.everythingFrom', 'Всё из «{plan}», а также:').replace('{plan}', planDisplayName(previous, locale))}
                                </p>
                            ) : null}
                            <ul className={clsx('space-y-1.5 text-sm text-[var(--text-secondary)]', previous ? 'mt-2' : 'mt-3 border-t border-[var(--border-subtle)] pt-3')}>
                                {(previous
                                    ? added.slice(0, CARD_FEATURES).map(feature => featureLabel(feature, t))
                                    : [t('pricing.card.booking', 'Онлайн-запись и календарь'), t('pricing.card.notifications', 'Напоминания клиентам в Telegram и в приложении')]
                                ).map(text => (
                                    <li key={text} className="flex gap-2"><span aria-hidden="true" className="text-[var(--status-success)]">✓</span>{text}</li>
                                ))}
                                {added.length > CARD_FEATURES && previous ? (
                                    <li className="text-[var(--text-muted)]">{t('pricing.card.more', 'И ещё {count} — в сравнении тарифов').replace('{count}', String(added.length - CARD_FEATURES))}</li>
                                ) : null}
                            </ul>
                        </section>
                    );
                })}
            </div>

            <details className="group rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]" data-testid="plan-compare">
                <summary className="motion-interactive flex min-h-11 cursor-pointer items-center justify-center gap-2 px-4 py-3 font-medium text-[var(--accent-text)]">
                    {t('pricing.compare.toggle', 'Сравнить тарифы')}
                    <span aria-hidden="true" className="transition-transform group-open:rotate-180">▾</span>
                </summary>
                <div className="overflow-x-auto border-t border-[var(--border-subtle)]">
                    <table className="w-full min-w-[34rem] text-left text-sm">
                        <caption className="sr-only">{t('pricing.compare.caption', 'Что входит в каждый тариф')}</caption>
                        <thead>
                            <tr className="text-[var(--text-primary)]">
                                <th scope="col" className="sticky left-0 bg-[var(--surface-card)] p-3 font-semibold">{t('pricing.compare.feature', 'Возможность')}</th>
                                {plans.map(plan => <th key={plan.code} scope="col" className="p-3 text-center font-semibold">{planDisplayName(plan, locale)}</th>)}
                            </tr>
                        </thead>
                        <tbody className="text-[var(--text-secondary)]">
                            {[
                                { label: t('pricing.compare.staff', 'Активные мастера'), cell: (plan: BillingCatalogPlan) => limitText(plan.max_active_staff, t, locale) },
                                { label: t('pricing.compare.branches', 'Филиалы'), cell: (plan: BillingCatalogPlan) => limitText(plan.max_branches, t, locale) },
                            ].map(row => (
                                <tr key={row.label} className="border-t border-[var(--border-subtle)]">
                                    <th scope="row" className="sticky left-0 bg-[var(--surface-card)] p-3 font-normal">{row.label}</th>
                                    {plans.map(plan => <td key={plan.code} className="p-3 text-center">{row.cell(plan)}</td>)}
                                </tr>
                            ))}
                            {baseRows.map(label => (
                                <tr key={label} className="border-t border-[var(--border-subtle)]">
                                    <th scope="row" className="sticky left-0 bg-[var(--surface-card)] p-3 font-normal">{label}</th>
                                    {plans.map(plan => <td key={plan.code} className="p-3 text-center"><Mark included label={included} /></td>)}
                                </tr>
                            ))}
                            {PAID_FEATURES.map(feature => (
                                <tr key={feature} className="border-t border-[var(--border-subtle)]">
                                    <th scope="row" className="sticky left-0 bg-[var(--surface-card)] p-3 font-normal">{featureLabel(feature, t)}</th>
                                    {plans.map(plan => {
                                        const has = plan.features.includes(feature);
                                        return <td key={plan.code} className="p-3 text-center"><Mark included={has} label={has ? included : notIncluded} /></td>;
                                    })}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </details>

            <p className="type-caption text-center text-[var(--text-muted)]" data-testid="plan-soon">{t('pricing.soon', 'Скоро: сообщения клиентам в WhatsApp и письма на почту.')}</p>
        </div>
    );
}
