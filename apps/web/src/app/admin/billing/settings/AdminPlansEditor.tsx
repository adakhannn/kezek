'use client';

import { useCallback, useEffect, useState } from 'react';

import { AdminFormSection } from '../../_components/AdminFormSection';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { PAID_FEATURES } from '@/components/billing/PlanCards';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { billingErrorMessage, billingRequest, billingSend, type BillingApiResult } from '@/lib/billing/billingClient';
import type { AdminBillingPlan } from '@/lib/billing/billingTypes';
import { featureLabel } from '@/lib/billing/planUpgrade';

type Draft = {
    name_ru: string;
    name_ky: string;
    name_en: string;
    price_month_som: string;
    price_year_som: string;
    max_active_staff: string;
    max_branches: string;
    whatsapp_monthly_quota: string;
    assistant_monthly_quota: string;
    client_assistant_monthly_quota: string;
    /** The internal cost caps in US dollars (stored as micro-USD). */
    assistant_cost_cap_usd: string;
    client_assistant_cost_cap_usd: string;
    features: string[];
    is_public: boolean;
    sort: string;
};

const numberText = (value: number | undefined) => (typeof value === 'number' ? String(value) : '');
/** 15000000 micro-USD -> «15»; 2500000 -> «2.5». */
export const microToUsd = (value: number | undefined) => (typeof value === 'number' ? String(value / 1_000_000) : '');
/** «15» / «2.5» dollars -> micro-USD; NaN when empty or not a number. */
export const usdToMicro = (value: string) => (value.trim() === '' ? NaN : Math.round(Number(value.replace(',', '.')) * 1_000_000));

function toDraft(plan: AdminBillingPlan): Draft {
    return {
        name_ru: plan.name_ru,
        name_ky: plan.name_ky,
        name_en: plan.name_en,
        price_month_som: String(plan.price_month_som),
        price_year_som: String(plan.price_year_som),
        max_active_staff: plan.max_active_staff === null ? '' : String(plan.max_active_staff),
        max_branches: String(plan.max_branches),
        whatsapp_monthly_quota: String(plan.whatsapp_monthly_quota),
        assistant_monthly_quota: numberText(plan.assistant_monthly_quota),
        client_assistant_monthly_quota: numberText(plan.client_assistant_monthly_quota),
        assistant_cost_cap_usd: microToUsd(plan.assistant_monthly_cost_cap_micro_usd),
        client_assistant_cost_cap_usd: microToUsd(plan.client_assistant_monthly_cost_cap_micro_usd),
        features: [...plan.features],
        is_public: plan.is_public !== false,
        sort: String(plan.sort),
    };
}

const int = (value: string) => (value.trim() === '' ? NaN : Number(value));

/** Only the changed fields of a plan (PUT /admin/api/billing/plans takes a partial patch). */
export function planPatch(plan: AdminBillingPlan, draft: Draft): Record<string, unknown> {
    const patch: Record<string, unknown> = {};
    for (const key of ['name_ru', 'name_ky', 'name_en'] as const) if (draft[key].trim() !== plan[key]) patch[key] = draft[key].trim();
    for (const key of ['price_month_som', 'price_year_som', 'max_branches', 'whatsapp_monthly_quota', 'sort'] as const) {
        if (int(draft[key]) !== plan[key]) patch[key] = int(draft[key]);
    }
    // The AI fields (20261231110000): only when the plan row has them, so an old API answer never sends NaN.
    for (const key of ['assistant_monthly_quota', 'client_assistant_monthly_quota'] as const) {
        if (typeof plan[key] === 'number' && int(draft[key]) !== plan[key]) patch[key] = int(draft[key]);
    }
    const caps = [
        ['assistant_monthly_cost_cap_micro_usd', draft.assistant_cost_cap_usd],
        ['client_assistant_monthly_cost_cap_micro_usd', draft.client_assistant_cost_cap_usd],
    ] as const;
    for (const [key, usd] of caps) {
        if (typeof plan[key] === 'number' && usdToMicro(usd) !== plan[key]) patch[key] = usdToMicro(usd);
    }
    const staff = draft.max_active_staff.trim() === '' ? null : int(draft.max_active_staff);
    if (staff !== plan.max_active_staff) patch.max_active_staff = staff;
    const features = PAID_FEATURES.filter(feature => draft.features.includes(feature));
    if (features.join(',') !== PAID_FEATURES.filter(feature => plan.features.includes(feature)).join(',')) patch.features = features;
    if (draft.is_public !== (plan.is_public !== false)) patch.is_public = draft.is_public;
    return patch;
}

function PlanEditor({ plan, onSaved }: { plan: AdminBillingPlan; onSaved: (message: string, plan: AdminBillingPlan) => void }) {
    const { t } = useLanguage();
    const [draft, setDraft] = useState(() => toDraft(plan));
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const set = (patch: Partial<Draft>) => setDraft(current => ({ ...current, ...patch }));
    const patch = planPatch(plan, draft);
    const changed = Object.keys(patch).length > 0;

    async function save() {
        setBusy(true);
        setError(null);
        const result = await billingSend<{ plan: AdminBillingPlan & { price_locked_subscriptions?: number } }>('/admin/api/billing/plans', { code: plan.code, patch }, 'PUT');
        setBusy(false);
        if (!result.ok) { setError(billingErrorMessage(result, t)); return; }
        const locked = result.data.plan.price_locked_subscriptions ?? 0;
        onSaved(locked > 0
            ? t('adminBilling.plans.savedLocked', 'Тариф сохранён. Прежняя цена продления зафиксирована на 30 дней для подписок: {count}.').replace('{count}', String(locked))
            : t('adminBilling.plans.saved', 'Тариф сохранён.'), result.data.plan);
    }

    return (
        <section className="rounded-[var(--radius-lg)] border border-[var(--border-subtle)] p-4" data-testid={`admin-plan-${plan.code}`}>
            <div className="mb-3 flex items-center justify-between gap-2">
                <h4 className="type-label text-[var(--text-primary)]">{`${plan.name_ru} (${plan.code})`}</h4>
                <label className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
                    <input type="checkbox" checked={draft.is_public} onChange={event => set({ is_public: event.target.checked })} />
                    {t('adminBilling.plans.public', 'В публичном каталоге')}
                </label>
            </div>
            {error ? <AlertBanner className="mb-3" variant="danger" message={error} compact /> : null}
            <div className="grid gap-3 sm:grid-cols-3">
                <Input fieldSize="sm" label={t('adminBilling.plans.nameRu', 'Название (рус.)')} value={draft.name_ru} maxLength={60} onChange={event => set({ name_ru: event.target.value })} />
                <Input fieldSize="sm" label={t('adminBilling.plans.nameKy', 'Название (кырг.)')} value={draft.name_ky} maxLength={60} onChange={event => set({ name_ky: event.target.value })} />
                <Input fieldSize="sm" label={t('adminBilling.plans.nameEn', 'Название (англ.)')} value={draft.name_en} maxLength={60} onChange={event => set({ name_en: event.target.value })} />
                <Input fieldSize="sm" type="number" min={0} label={t('adminBilling.plans.priceMonth', 'Цена в месяц, сом')} value={draft.price_month_som} onChange={event => set({ price_month_som: event.target.value })} />
                <Input fieldSize="sm" type="number" min={0} label={t('adminBilling.plans.priceYear', 'Цена за год, сом')} value={draft.price_year_som} onChange={event => set({ price_year_som: event.target.value })} />
                <Input fieldSize="sm" type="number" min={0} label={t('adminBilling.plans.sort', 'Порядок')} value={draft.sort} onChange={event => set({ sort: event.target.value })} />
                <Input fieldSize="sm" type="number" min={1} label={t('adminBilling.plans.staff', 'Активных мастеров')} value={draft.max_active_staff} placeholder={t('billing.limit.unlimited', 'без лимита')} onChange={event => set({ max_active_staff: event.target.value })} helperText={t('adminBilling.plans.staffHint', 'Пусто — без лимита.')} />
                <Input fieldSize="sm" type="number" min={1} label={t('adminBilling.plans.branches', 'Филиалов')} value={draft.max_branches} onChange={event => set({ max_branches: event.target.value })} />
                <Input fieldSize="sm" type="number" min={0} label={t('adminBilling.plans.whatsapp', 'WhatsApp в месяц')} value={draft.whatsapp_monthly_quota} onChange={event => set({ whatsapp_monthly_quota: event.target.value })} />
            </div>
            {typeof plan.assistant_monthly_quota === 'number' ? (
                <fieldset className="mt-3" data-testid={`admin-plan-ai-${plan.code}`}>
                    <legend className="type-caption mb-1 text-[var(--text-muted)]">{t('adminBilling.plans.ai', 'ИИ-функции')}</legend>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Input fieldSize="sm" type="number" min={0} label={t('adminBilling.plans.assistantQuota', 'Вопросов ИИ-помощнику в месяц')} value={draft.assistant_monthly_quota} onChange={event => set({ assistant_monthly_quota: event.target.value })} helperText={t('adminBilling.plans.quotaHint', '0 — не входит в тариф. Видят клиенты.')} />
                        <Input fieldSize="sm" type="number" min={0} label={t('adminBilling.plans.clientChatQuota', 'Сообщений чат-записи в месяц')} value={draft.client_assistant_monthly_quota} onChange={event => set({ client_assistant_monthly_quota: event.target.value })} helperText={t('adminBilling.plans.quotaHint', '0 — не входит в тариф. Видят клиенты.')} />
                        <Input fieldSize="sm" type="number" min={0} step="0.01" label={t('adminBilling.plans.assistantCap', 'Потолок расходов помощника, $ в месяц')} value={draft.assistant_cost_cap_usd} onChange={event => set({ assistant_cost_cap_usd: event.target.value })} helperText={t('adminBilling.plans.capHint', 'Внутренний: клиентам не показывается. 0 выключает функцию — в тарифе клиенты увидят «не входит».')} />
                        <Input fieldSize="sm" type="number" min={0} step="0.01" label={t('adminBilling.plans.clientChatCap', 'Потолок расходов чат-записи, $ в месяц')} value={draft.client_assistant_cost_cap_usd} onChange={event => set({ client_assistant_cost_cap_usd: event.target.value })} helperText={t('adminBilling.plans.capHint', 'Внутренний: клиентам не показывается. 0 выключает функцию — в тарифе клиенты увидят «не входит».')} />
                    </div>
                </fieldset>
            ) : null}
            <fieldset className="mt-3">
                <legend className="type-caption mb-1 text-[var(--text-muted)]">{t('adminBilling.plans.features', 'Платные разделы')}</legend>
                <div className="grid gap-1 sm:grid-cols-2">
                    {PAID_FEATURES.map(feature => (
                        <label key={feature} className="flex items-center gap-2 text-sm text-[var(--text-primary)]">
                            <input
                                type="checkbox"
                                checked={draft.features.includes(feature)}
                                onChange={event => set({ features: event.target.checked ? [...draft.features, feature] : draft.features.filter(item => item !== feature) })}
                            />
                            {featureLabel(feature, t)}
                        </label>
                    ))}
                </div>
            </fieldset>
            <div className="mt-3 flex justify-end">
                <Button type="button" size="sm" onClick={() => void save()} disabled={!changed || busy} isLoading={busy}>{t('adminBilling.save', 'Сохранить')}</Button>
            </div>
        </section>
    );
}

/** The plan catalog editor: prices, limits, AI quotas and internal cost caps, features, public flag (billing_plans). */
export function AdminPlansEditor({ onSaved }: { onSaved: (message: string) => void }) {
    const { t } = useLanguage();
    const [plans, setPlans] = useState<AdminBillingPlan[] | null>(null);
    const [error, setError] = useState<string | null>(null);

    const apply = useCallback((result: BillingApiResult<{ plans: AdminBillingPlan[] }>) => {
        if (!result.ok) { setError(billingErrorMessage(result, t)); return; }
        setError(null);
        setPlans(result.data.plans);
    }, [t]);

    useEffect(() => {
        let active = true;
        void billingRequest<{ plans: AdminBillingPlan[] }>('/admin/api/billing/plans').then(result => { if (active) apply(result); });
        return () => { active = false; };
    }, [apply]);

    return (
        <AdminFormSection
            title={t('adminBilling.plans.title', 'Каталог тарифов')}
            description={t('adminBilling.plans.hint', 'Изменение цены не трогает выставленные счета; при повышении подписки этого тарифа продлеваются по прежней цене ещё 30 дней.')}
        >
            {error ? <AlertBanner variant="danger" message={error} compact /> : null}
            {(plans ?? []).map(plan => (
                <PlanEditor
                    key={`${plan.code}-${JSON.stringify(plan)}`}
                    plan={plan}
                    onSaved={(message, saved) => {
                        setPlans(current => (current ?? []).map(item => (item.code === saved.code ? { ...item, ...saved } : item)));
                        onSaved(message);
                    }}
                />
            ))}
        </AdminFormSection>
    );
}
