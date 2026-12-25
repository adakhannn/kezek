'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useDashboardBizId } from '@/app/dashboard/components/DashboardBizContext';
import { PlanUpgradeNotice } from '@/components/billing/PlanUpgradeNotice';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import Link from '@/components/ui/IntentLink';
import { planUpgradeFromPayload, type PlanUpgradeInfo } from '@/lib/billing/planUpgrade';
import { pagesChanged } from '@/lib/pagesChanged';
import { bizHeaders } from '@/lib/requestedBusinessHeader';

export type BranchOption = { id: string; name: string };
export type ServiceOption = { id: string; name_ru: string; branch_id: string };

export type VisitPackagePlanFormInitial = {
    id?: string;
    name_ru: string;
    name_ky: string | null;
    name_en: string | null;
    visit_count: number;
    validity_days: number;
    discount_type: 'percent' | 'fixed_price';
    discount_value: number;
    service_id: string | null;
    branch_ids: string[] | null;
    /** Sale price: the package is a prepayment; null: a discount card. */
    price: number | null;
    is_active?: boolean;
};

type Props = {
    initial: VisitPackagePlanFormInitial;
    branches: BranchOption[];
    services: ServiceOption[];
};

export default function VisitPackagePlanForm({ initial, branches, services }: Props) {
    const router = useRouter();
    const { t } = useLanguage();
    const bizId = useDashboardBizId();
    const isEdit = !!initial.id;

    const [form, setForm] = useState<VisitPackagePlanFormInitial>({
        ...initial,
        branch_ids: initial.branch_ids ?? null,
    });
    const [saving, setSaving] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const [upgrade, setUpgrade] = useState<PlanUpgradeInfo | null>(null);

    const allBranchesSelected = useMemo(
        () =>
            (form.branch_ids ?? []).length === branches.length &&
            branches.length > 0,
        [form.branch_ids, branches.length]
    );

    const toggleBranch = (id: string) => {
        setForm((f) => {
            const ids = new Set(f.branch_ids ?? []);
            if (ids.has(id)) ids.delete(id);
            else ids.add(id);
            const next = ids.size === 0 ? null : Array.from(ids);
            return { ...f, branch_ids: next };
        });
    };

    const toggleAllBranches = () => {
        setForm((f) => ({
            ...f,
            branch_ids: allBranchesSelected ? null : branches.map((b) => b.id),
        }));
    };

    const serviceLabel = (s: ServiceOption) => {
        const branch = branches.find((b) => b.id === s.branch_id);
        return branch ? `${s.name_ru} (${branch.name})` : s.name_ru;
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setErr(null);
        setSaving(true);
        try {
            const nameRu = form.name_ru.trim();
            if (!nameRu) {
                setErr(t('dashboard.visitPackages.form.error.nameRequired', 'Название (русский) обязательно'));
                setSaving(false);
                return;
            }
            if (form.visit_count < 1 || form.visit_count > 1000) {
                setErr(t('dashboard.visitPackages.form.error.visitCount', 'Количество визитов: от 1 до 1000'));
                setSaving(false);
                return;
            }
            if (form.validity_days < 1 || form.validity_days > 3650) {
                setErr(t('dashboard.visitPackages.form.error.validityDays', 'Срок действия: от 1 до 3650 дней'));
                setSaving(false);
                return;
            }
            const prepaid = form.price != null;
            // A legacy card plan whose discount the owner does not touch can still be renamed or switched off (the server
            // checks the discount only when it changes, 20261227090200).
            const cardTermsUnchanged = isEdit && !prepaid && initial.price == null
                && form.discount_type === initial.discount_type && form.discount_value === initial.discount_value;
            if (!prepaid && !cardTermsUnchanged && form.discount_type === 'percent' && !(form.discount_value >= 1 && form.discount_value <= 100)) {
                setErr(t('ops.packages.form.error.percentRange', 'Скидка в процентах: от 1 до 100'));
                setSaving(false);
                return;
            }
            if (!prepaid && !cardTermsUnchanged && form.discount_type === 'fixed_price' && !(form.discount_value > 0 && form.discount_value <= 100000)) {
                setErr(t('ops.packages.form.error.visitPrice', 'Цена за визит: больше 0 и не больше 100 000 сом'));
                setSaving(false);
                return;
            }
            // Switching a plan off: say what happens to the packages already sold (they keep their terms).
            if (isEdit && initial.is_active !== false && form.is_active === false
                && !window.confirm(t('ops.packages.form.deactivateConfirm', 'Снять тип пакета с продажи? Новые продажи будут недоступны, уже проданные пакеты продолжат действовать на своих условиях.'))) {
                setSaving(false);
                return;
            }

            if (form.price != null && (!(form.price > 0) || form.price > 100000000 || Math.abs(Math.round(form.price * 100) - form.price * 100) > 1e-6)) {
                setErr(t('dashboard.visitPackages.form.error.price', 'Цена пакета: больше 0 и не больше 100 000 000, до тыйына'));
                setSaving(false);
                return;
            }

            const payload = {
                name_ru: nameRu,
                name_ky: form.name_ky?.trim() || null,
                name_en: form.name_en?.trim() || null,
                visit_count: form.visit_count,
                validity_days: form.validity_days,
                // A prepaid plan has no discount: the server stores percent 0.
                ...(prepaid ? {} : { discount_type: form.discount_type, discount_value: form.discount_value }),
                service_id: form.service_id || null,
                branch_ids: form.branch_ids && form.branch_ids.length > 0 ? form.branch_ids : null,
                price: form.price,
                ...(isEdit && form.is_active !== undefined ? { is_active: form.is_active } : {}),
            };

            const url = isEdit
                ? `/api/dashboard/visit-package-plans/${initial.id}`
                : '/api/dashboard/visit-package-plans';
            const method = isEdit ? 'PATCH' : 'POST';
            const res = await fetch(url, {
                method,
                headers: { 'Content-Type': 'application/json', ...bizHeaders(bizId) },
                body: JSON.stringify(payload),
            });
            const json = await res.json().catch(() => ({ ok: false }));
            const upgradeNeeded = planUpgradeFromPayload(json);
            if (upgradeNeeded) {
                setUpgrade(upgradeNeeded);
                setSaving(false);
                return;
            }
            if (!res.ok || !json?.ok) {
                setErr((json?.message ?? json?.error ?? `HTTP ${res.status}`) as string);
                setSaving(false);
                return;
            }
            router.push('/dashboard/visit-packages');
            pagesChanged();
        } catch (e) {
            setErr(e instanceof Error ? e.message : t('dashboard.visitPackages.form.error.save', 'Ошибка сохранения'));
            setSaving(false);
        }
    };

    return (
        <form data-testid="visit-package-plan-form" onSubmit={handleSubmit} className="space-y-6">
            {err && (
                <AlertBanner variant="danger" message={err} compact />
            )}
            {upgrade ? <PlanUpgradeNotice info={upgrade} onClose={() => setUpgrade(null)} /> : null}

            <div className="space-y-4">
                <Input
                    label={t('dashboard.visitPackages.form.nameRu', 'Название (русский) *')}
                    value={form.name_ru}
                    onChange={(e) => setForm((f) => ({ ...f, name_ru: e.target.value }))}
                    required
                    placeholder={t('dashboard.visitPackages.form.namePlaceholder', 'Например: 5 визитов')}
                />
                <Input
                    label={t('dashboard.visitPackages.form.nameKy', 'Название (кыргызский)')}
                    value={form.name_ky ?? ''}
                    onChange={(e) => setForm((f) => ({ ...f, name_ky: e.target.value || null }))}
                />
                <Input
                    label={t('dashboard.visitPackages.form.nameEn', 'Название (английский)')}
                    value={form.name_en ?? ''}
                    onChange={(e) => setForm((f) => ({ ...f, name_en: e.target.value || null }))}
                />
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
                <Input
                    label={t('dashboard.visitPackages.form.visitCount', 'Количество визитов')}
                    type="number"
                    min={1}
                    max={1000}
                    value={form.visit_count}
                    onChange={(e) =>
                        setForm((f) => ({ ...f, visit_count: Math.max(0, parseInt(String(e.target.value), 10) || 0) }))
                    }
                    required
                />
                <Input
                    label={t('dashboard.visitPackages.form.validityDays', 'Срок действия (дней)')}
                    type="number"
                    min={1}
                    max={3650}
                    value={form.validity_days}
                    onChange={(e) =>
                        setForm((f) => ({
                            ...f,
                            validity_days: Math.max(0, parseInt(String(e.target.value), 10) || 0),
                        }))
                    }
                    required
                />
            </div>

            <div className="space-y-1">
                <Input
                    label={t('dashboard.visitPackages.form.price', 'Цена пакета, сом')}
                    type="number"
                    min={0}
                    max={100000000}
                    step={0.01}
                    value={form.price ?? ''}
                    onChange={(e) => {
                        const raw = String(e.target.value).trim();
                        const value = raw === '' ? null : parseFloat(raw);
                        setForm((f) => ({ ...f, price: value == null || Number.isNaN(value) ? null : value }));
                    }}
                />
                <p className="text-xs text-[var(--text-muted)]">
                    {t('dashboard.visitPackages.form.priceHint', 'С ценой пакет — предоплата. Пусто — клубная карта.')}
                </p>
            </div>

            {form.price != null ? (
                <p data-testid="plan-prepaid-no-discount" className="text-sm text-[var(--text-secondary)]">
                    {t('ops.packages.form.prepaidNoDiscount', 'Пакет с ценой — предоплата: скидки нет, визит стоит цена / число визитов.')}
                </p>
            ) : (
            <>
            <div className="space-y-2">
                <label className="block text-sm font-medium text-[var(--text-secondary)]">
                    {t('dashboard.visitPackages.form.discountType', 'Тип скидки')}
                </label>
                <div className="flex gap-4">
                    <label className="flex items-center gap-2 cursor-pointer">
                        <input
                            type="radio"
                            name="discount_type"
                            checked={form.discount_type === 'percent'}
                            onChange={() => setForm((f) => (f.discount_type === 'percent' ? f : { ...f, discount_type: 'percent', discount_value: 0 }))}
                            className="w-4 h-4 text-[var(--accent-text)] border-[var(--border-default)]"
                        />
                        <span className="text-sm text-[var(--text-secondary)]">
                            {t('dashboard.visitPackages.form.discountPercent', 'Процент')}
                        </span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                        <input
                            type="radio"
                            name="discount_type"
                            checked={form.discount_type === 'fixed_price'}
                            onChange={() => setForm((f) => (f.discount_type === 'fixed_price' ? f : { ...f, discount_type: 'fixed_price', discount_value: 0 }))}
                            className="w-4 h-4 text-[var(--accent-text)] border-[var(--border-default)]"
                        />
                        <span className="text-sm text-[var(--text-secondary)]">
                            {t('dashboard.visitPackages.form.discountFixed', 'Фиксированная цена за визит')}
                        </span>
                    </label>
                </div>
            </div>

            <Input
                label={form.discount_type === 'percent'
                    ? t('ops.packages.form.discountPercentValue', 'Скидка, %')
                    : t('ops.packages.form.visitPrice', 'Цена за визит')}
                type="number"
                min={form.discount_type === 'percent' ? 1 : 0.01}
                max={form.discount_type === 'percent' ? 100 : 100000}
                step={form.discount_type === 'percent' ? 1 : 0.01}
                value={form.discount_value}
                onChange={(e) =>
                    setForm((f) => ({
                        ...f,
                        discount_value: Math.max(0, parseFloat(String(e.target.value)) || 0),
                    }))
                }
                required
            />
            </>
            )}

            <div className="space-y-2">
                <label className="block text-sm font-medium text-[var(--text-secondary)]">
                    {t('dashboard.visitPackages.form.service', 'Услуга')}
                </label>
                <select
                    value={form.service_id ?? ''}
                    onChange={(e) =>
                        setForm((f) => ({
                            ...f,
                            service_id: e.target.value || null,
                        }))
                    }
                    className="w-full px-4 py-3 rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] text-[var(--text-primary)] text-sm"
                >
                    <option value="">{t('dashboard.visitPackages.form.serviceAny', 'Любая услуга')}</option>
                    {services.map((s) => (
                        <option key={s.id} value={s.id}>
                            {serviceLabel(s)}
                        </option>
                    ))}
                </select>
            </div>

            <div className="space-y-3">
                <div className="flex items-center justify-between">
                    <label className="text-sm font-medium text-[var(--text-secondary)]">
                        {t('dashboard.visitPackages.form.branches', 'Филиалы')}
                    </label>
                    <button
                        type="button"
                        className="text-xs font-medium text-[var(--accent-text)] hover:underline"
                        onClick={toggleAllBranches}
                    >
                        {allBranchesSelected
                            ? t('dashboard.visitPackages.form.branchesClearAll', 'Снять все')
                            : t('dashboard.visitPackages.form.branchesAll', 'Все филиалы')}
                    </button>
                </div>
                <div className="max-h-56 overflow-auto bg-[var(--surface-raised)] rounded-lg border border-[var(--border-subtle)] p-4 space-y-2">
                    {branches.map((b) => {
                        const checked = (form.branch_ids ?? []).includes(b.id);
                        return (
                            <label
                                key={b.id}
                                className="flex items-center gap-3 p-2 rounded-lg hover:bg-[var(--surface-raised)] cursor-pointer"
                            >
                                <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleBranch(b.id)}
                                    className="w-5 h-5 text-[var(--accent-text)] focus:ring-[var(--focus-ring)] rounded border-[var(--border-default)]"
                                />
                                <span className="text-sm text-[var(--text-secondary)]">{b.name}</span>
                            </label>
                        );
                    })}
                    {branches.length === 0 && (
                        <p className="text-sm text-[var(--text-muted)] p-2">
                            {t('dashboard.visitPackages.form.noBranches', 'Нет активных филиалов')}
                        </p>
                    )}
                </div>
                <p className="text-xs text-[var(--text-muted)]">
                    {t('dashboard.visitPackages.form.branchesHint', 'Пусто = пакет действует во всех филиалах')}
                </p>
            </div>

            {isEdit && (
                <p data-testid="plan-future-sales-only" className="text-sm text-[var(--status-warning-text)]">
                    {t('ops.packages.form.futureSalesOnly', 'Изменения действуют только для новых продаж. Уже проданные пакеты сохраняют свои условия.')}
                </p>
            )}

            {isEdit && (
                <div className="flex items-center gap-3 p-4 bg-[var(--surface-raised)] rounded-lg border border-[var(--border-subtle)]">
                    <input
                        id="is_active"
                        type="checkbox"
                        checked={form.is_active !== false}
                        onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))}
                        className="w-5 h-5 text-[var(--accent-text)] focus:ring-[var(--focus-ring)] rounded border-[var(--border-default)]"
                    />
                    <label htmlFor="is_active" className="text-sm font-medium text-[var(--text-secondary)] cursor-pointer">
                        {t('dashboard.visitPackages.form.active', 'Активен (доступен для продажи)')}
                    </label>
                </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-2">
                <Button data-testid="visit-package-plan-submit" type="submit" disabled={saving} isLoading={saving}>
                    {saving
                        ? t('dashboard.visitPackages.form.saving', 'Сохранение…')
                        : t('dashboard.visitPackages.form.save', 'Сохранить')}
                </Button>
                <Link
                    href="/dashboard/visit-packages"
                    className="inline-flex items-center text-sm font-medium text-[var(--accent-text)] hover:underline"
                >
                    {t('dashboard.visitPackages.form.back', 'Назад к списку')}
                </Link>
            </div>
        </form>
    );
}
