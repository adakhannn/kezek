'use client';

import { useCallback, useEffect, useState } from 'react';

import { AdminFormSection } from '../../_components/AdminFormSection';
import { somToTyiyn } from '../[bizId]/AdminBillingActions';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { billingErrorMessage, billingRequest, billingSend, type BillingApiResult } from '@/lib/billing/billingClient';
import { formatBillingDate, formatTyiyn } from '@/lib/billing/billingFormat';

const PROMO_URL = '/admin/api/billing/promo-codes';

type PromoCode = {
    code: string;
    percent: number | null;
    fixed_tyiyn: number | null;
    valid_until: string | null;
    max_uses: number | null;
    uses: number;
    is_active: boolean;
    description: string | null;
    created_at: string;
};

/** The POST body of a new promo code, or a dictionary key of the first problem. */
export function promoBody(values: { code: string; kind: 'percent' | 'fixed'; value: string; validUntil: string; maxUses: string; description: string }):
    { ok: true; body: Record<string, unknown> } | { ok: false; error: string } {
    const code = values.code.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,32}$/.test(code)) return { ok: false, error: 'adminBilling.promo.codeInvalid' };
    const body: Record<string, unknown> = { code, description: values.description.trim() || null };
    if (values.kind === 'percent') {
        const percent = Number(values.value);
        if (!Number.isInteger(percent) || percent < 1 || percent > 99) return { ok: false, error: 'adminBilling.promo.percentInvalid' };
        body.percent = percent;
    } else {
        const tyiyn = somToTyiyn(values.value);
        if (!tyiyn) return { ok: false, error: 'adminBilling.promo.fixedInvalid' };
        body.fixed_tyiyn = tyiyn;
    }
    if (values.validUntil) body.valid_until = `${values.validUntil}T23:59:59+06:00`;
    if (values.maxUses.trim()) {
        const maxUses = Number(values.maxUses);
        if (!Number.isInteger(maxUses) || maxUses < 1) return { ok: false, error: 'adminBilling.promo.maxUsesInvalid' };
        body.max_uses = maxUses;
    }
    return { ok: true, body };
}

/** Promo codes: the list and a form for a new one (percent or fixed som). */
export function AdminPromoCodes({ onSaved }: { onSaved: (message: string) => void }) {
    const { t, locale } = useLanguage();
    const [codes, setCodes] = useState<PromoCode[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [values, setValues] = useState({ code: '', kind: 'percent' as 'percent' | 'fixed', value: '', validUntil: '', maxUses: '', description: '' });

    const apply = useCallback((result: BillingApiResult<{ promo_codes: PromoCode[] }>) => {
        if (!result.ok) { setError(billingErrorMessage(result, t)); return; }
        setCodes(result.data.promo_codes);
    }, [t]);

    useEffect(() => {
        let active = true;
        void billingRequest<{ promo_codes: PromoCode[] }>(PROMO_URL).then(result => { if (active) apply(result); });
        return () => { active = false; };
    }, [apply]);

    const load = () => billingRequest<{ promo_codes: PromoCode[] }>(PROMO_URL).then(apply);

    async function create(event: React.FormEvent) {
        event.preventDefault();
        const built = promoBody(values);
        if (!built.ok) { setError(t(built.error)); return; }
        setBusy(true);
        setError(null);
        const result = await billingSend('/admin/api/billing/promo-codes', built.body);
        setBusy(false);
        if (!result.ok) { setError(billingErrorMessage(result, t)); return; }
        setValues({ code: '', kind: 'percent', value: '', validUntil: '', maxUses: '', description: '' });
        onSaved(t('adminBilling.promo.created', 'Промокод создан.'));
        await load();
    }

    return (
        <AdminFormSection title={t('adminBilling.promo.title', 'Промокоды')} description={t('adminBilling.promo.hint', 'Промокод привязывает супер-админ в карточке бизнеса или при выставлении счёта. Лимит использований — число бизнесов.')}>
            {error ? <AlertBanner variant="danger" message={error} compact /> : null}
            {codes.length ? (
                <ul className="divide-y divide-[var(--border-subtle)]" data-testid="admin-promo-list">
                    {codes.map(code => (
                        <li key={code.code} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between">
                            <div className="min-w-0">
                                <p className="type-body font-mono font-medium text-[var(--text-primary)]">{code.code}</p>
                                {code.description ? <p className="type-caption text-[var(--text-muted)]">{code.description}</p> : null}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-sm text-[var(--text-secondary)]">
                                <span>{code.percent ? `−${code.percent} %` : `− ${formatTyiyn(code.fixed_tyiyn ?? 0, locale, t)}`}</span>
                                <span>{t('adminBilling.promo.uses', 'Использований: {uses} из {max}').replace('{uses}', String(code.uses)).replace('{max}', code.max_uses ? String(code.max_uses) : '∞')}</span>
                                {code.valid_until ? <span>{t('adminBilling.promo.until', 'до {date}').replace('{date}', formatBillingDate(code.valid_until, locale))}</span> : null}
                                {!code.is_active ? <Badge size="sm">{t('adminBilling.promo.inactive', 'выключен')}</Badge> : null}
                            </div>
                        </li>
                    ))}
                </ul>
            ) : <p className="type-body text-[var(--text-muted)]">{t('adminBilling.promo.empty', 'Промокодов пока нет.')}</p>}

            <form onSubmit={create} className="space-y-3 border-t border-[var(--border-subtle)] pt-4" data-testid="admin-promo-form">
                <div className="grid gap-3 sm:grid-cols-3">
                    <Input label={t('billing.field.promoCode', 'Промокод')} value={values.code} maxLength={32} onChange={event => setValues(v => ({ ...v, code: event.target.value }))} helperText={t('adminBilling.promo.codeHint', 'A–Z, 0–9, «_», «-», 3–32 символа.')} />
                    <Select label={t('adminBilling.promo.kind', 'Скидка')} value={values.kind} onChange={event => setValues(v => ({ ...v, kind: event.target.value === 'fixed' ? 'fixed' : 'percent' }))}>
                        <option value="percent">{t('adminBilling.promo.percent', 'Процент')}</option>
                        <option value="fixed">{t('adminBilling.promo.fixed', 'Фиксированная, сом')}</option>
                    </Select>
                    <Input label={values.kind === 'percent' ? t('adminBilling.promo.percentValue', 'Процент (1–99)') : t('adminBilling.promo.fixedValue', 'Сумма, сом')} value={values.value} inputMode="decimal" onChange={event => setValues(v => ({ ...v, value: event.target.value }))} />
                    <Input type="date" label={t('adminBilling.promo.validUntil', 'Действует до')} value={values.validUntil} onChange={event => setValues(v => ({ ...v, validUntil: event.target.value }))} helperText={t('adminBilling.optional', 'Необязательно')} />
                    <Input type="number" min={1} label={t('adminBilling.promo.maxUses', 'Лимит бизнесов')} value={values.maxUses} onChange={event => setValues(v => ({ ...v, maxUses: event.target.value }))} helperText={t('adminBilling.optional', 'Необязательно')} />
                    <Input label={t('adminBilling.promo.description', 'Описание')} value={values.description} maxLength={300} onChange={event => setValues(v => ({ ...v, description: event.target.value }))} />
                </div>
                <div className="flex justify-end"><Button type="submit" isLoading={busy}>{t('adminBilling.promo.create', 'Создать промокод')}</Button></div>
            </form>
        </AdminFormSection>
    );
}
