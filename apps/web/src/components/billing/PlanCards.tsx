'use client';

import { clsx } from 'clsx';
import type { ReactNode } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Badge } from '@/components/ui/Badge';
import { aiPlanLines } from '@/lib/billing/aiQuotaText';
import { formatSom, planDisplayName } from '@/lib/billing/billingFormat';
import type { BillingCatalogPlan, BillingCycle } from '@/lib/billing/billingTypes';
import { featureLabel } from '@/lib/billing/planUpgrade';

type T = (key: string, fallback?: string) => string;

/** Paid features in the order of the tariff table (TARIFFS §2). */
export const PAID_FEATURES = ['finance', 'promotions', 'analytics_full', 'visit_packages', 'branch_analytics', 'priority_support'] as const;

/** What every plan has, including the free one. */
export function baseFeatures(t: T): string[] {
    return [
        t('billing.feature.base.booking', 'Онлайн-запись, календарь, ресепшен, услуги, смены, рейтинги'),
        t('billing.feature.base.notifications', 'Уведомления в Telegram, по e-mail и push'),
        t('billing.feature.base.analytics', 'Базовая аналитика (сводка за день и месяц)'),
    ];
}

/** Whole months the year price gives for free compared with 12 monthly payments. */
export function yearGiftMonths(plan: Pick<BillingCatalogPlan, 'price_month_som' | 'price_year_som'>): number {
    if (!plan.price_month_som || !plan.price_year_som) return 0;
    return Math.max(0, Math.round(12 - plan.price_year_som / plan.price_month_som));
}

/** «до 5» / «без лимита» */
export function limitText(value: number | null | undefined, t: T): string {
    return value === null || value === undefined ? t('billing.limit.unlimited', 'без лимита') : t('billing.limit.upTo', 'до {count}').replace('{count}', String(value));
}

/** The month/year switch of the plan comparison. */
export function CycleToggle({ cycle, onChange }: { cycle: BillingCycle; onChange: (cycle: BillingCycle) => void }) {
    const { t } = useLanguage();
    return (
        <div role="radiogroup" aria-label={t('billing.plans.cycle', 'Период оплаты')} className="inline-flex rounded-[var(--radius-card)] bg-[var(--surface-emphasis)] p-1">
            {(['month', 'year'] as const).map(value => (
                <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={cycle === value}
                    onClick={() => onChange(value)}
                    className={clsx(
                        'motion-interactive min-h-[36px] rounded-[var(--radius-md)] px-4 text-sm font-medium',
                        cycle === value ? 'bg-[var(--surface-card)] text-[var(--accent-primary)] shadow-[var(--shadow-sm)]' : 'text-[var(--text-secondary)]',
                    )}
                >
                    {value === 'month' ? t('billing.plans.monthly', 'Помесячно') : t('billing.plans.yearly', 'На год')}
                </button>
            ))}
        </div>
    );
}

/**
 * The plan catalog as cards (one per plan, mobile-friendly): price for the cycle, limits, features.
 * `renderAction` adds the choose button of the dashboard; the public page and the pre-launch card
 * show the catalog read-only.
 */
export function PlanCards({
    plans,
    cycle,
    currentCode,
    renderAction,
}: {
    plans: BillingCatalogPlan[];
    cycle: BillingCycle;
    currentCode?: string | null;
    renderAction?: (plan: BillingCatalogPlan) => ReactNode;
}) {
    const { t, locale } = useLanguage();
    const base = baseFeatures(t);
    return (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" data-testid="plan-cards">
            {plans.map(plan => {
                const price = cycle === 'year' ? plan.price_year_som : plan.price_month_som;
                const isCurrent = currentCode === plan.code;
                return (
                    <section
                        key={plan.code}
                        data-testid={`plan-card-${plan.code}`}
                        className={clsx(
                            'flex flex-col rounded-[var(--radius-card)] border bg-[var(--surface-card)] p-5',
                            isCurrent ? 'border-[var(--accent-primary)]' : 'border-[var(--border-subtle)]',
                        )}
                    >
                        <div className="flex items-start justify-between gap-2">
                            <h3 className="type-section-title text-[var(--text-primary)]">{planDisplayName(plan, locale)}</h3>
                            {isCurrent ? <Badge variant="accent" size="sm">{t('billing.plans.current', 'Ваш тариф')}</Badge> : null}
                        </div>
                        <p className="mt-2 text-2xl font-bold text-[var(--text-primary)]">
                            {price === 0 ? t('billing.plans.free', 'Бесплатно') : formatSom(price, locale, t)}
                        </p>
                        <p className="type-caption text-[var(--text-muted)]">
                            {price === 0 ? t('billing.plans.forever', 'навсегда')
                                : cycle === 'year' ? t('billing.plans.perYear', 'за год') : t('billing.plans.perMonth', 'в месяц')}
                        </p>
                        {cycle === 'year' && yearGiftMonths(plan) > 0 ? (
                            <p className="type-caption font-medium text-[var(--status-success)]">
                                {t('billing.plans.yearGift', 'Месяцев в подарок: {months}').replace('{months}', String(yearGiftMonths(plan)))}
                            </p>
                        ) : null}
                        <ul className="type-body mt-4 space-y-1.5 text-[var(--text-secondary)]">
                            <li>{t('billing.plans.staff', 'Активные мастера: {value}').replace('{value}', limitText(plan.max_active_staff, t))}</li>
                            <li>{t('billing.plans.branches', 'Филиалы: {value}').replace('{value}', limitText(plan.max_branches, t))}</li>
                            <li>
                                {plan.whatsapp_monthly_quota > 0
                                    ? t('billing.plans.whatsapp', 'WhatsApp клиентам: {count} в месяц').replace('{count}', String(plan.whatsapp_monthly_quota))
                                    : t('billing.plans.noWhatsapp', 'WhatsApp клиентам: нет')}
                            </li>
                            {aiPlanLines(plan, t, locale).map(line => <li key={line}>{line}</li>)}
                        </ul>
                        <ul className="mt-3 space-y-1.5 border-t border-[var(--border-subtle)] pt-3 text-sm">
                            {base.map(text => (
                                <li key={text} className="flex gap-2 text-[var(--text-secondary)]"><span aria-hidden="true" className="text-[var(--status-success)]">✓</span>{text}</li>
                            ))}
                            {PAID_FEATURES.map(feature => {
                                const included = plan.features.includes(feature);
                                return (
                                    <li key={feature} className={clsx('flex gap-2', included ? 'text-[var(--text-secondary)]' : 'text-[var(--text-muted)] line-through opacity-70')}>
                                        <span aria-hidden="true" className={included ? 'text-[var(--status-success)]' : ''}>{included ? '✓' : '—'}</span>
                                        <span>
                                            <span className="sr-only">{included ? t('billing.plans.included', 'Входит:') : t('billing.plans.notIncluded', 'Не входит:')} </span>
                                            {featureLabel(feature, t)}
                                        </span>
                                    </li>
                                );
                            })}
                        </ul>
                        {renderAction ? <div className="mt-5 pt-1">{renderAction(plan)}</div> : null}
                    </section>
                );
            })}
            {plans.some(plan => aiPlanLines(plan, t, locale).length > 0) ? (
                <p className="type-caption text-[var(--text-muted)] sm:col-span-2 xl:col-span-4" data-testid="plan-cards-ai-note">
                    {t('billing.plans.aiNote', 'Лимиты ИИ-помощника и чат-записи считаются по календарному месяцу. При очень длинных вопросах лимит может закончиться раньше.')}
                </p>
            ) : null}
        </div>
    );
}
