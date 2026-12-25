// apps/web/src/app/dashboard/branches/[id]/BranchPromotionsPanel.tsx
'use client';

import {
    formatPromotionCondition,
    isSupportedPromotionType,
    PROMOTION_PARAM_KEY,
    validatePromotionTypeParams,
    type SupportedPromotionType,
} from '@shared-client/promotions';
import { useCallback, useEffect, useId, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useDashboardBizId } from '@/app/dashboard/components/DashboardBizContext';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { PlanUpgradeDialog } from '@/components/billing/PlanUpgradeNotice';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { ToastContainer } from '@/components/ui/Toast';
import { useToast } from '@/hooks/useToast';
import { planUpgradeFromPayload, type PlanUpgradeInfo } from '@/lib/billing/planUpgrade';
import { formatDate } from '@/lib/dateFormat';
import { logError } from '@/lib/log';
import { promotionSaveErrorMessage } from '@/lib/promotionSaveErrorMessage';
import { bizHeaders } from '@/lib/requestedBusinessHeader';

type Promotion = {
    id: string;
    promotion_type: string;
    params: Record<string, unknown> | null;
    title_ru: string;
    title_ky?: string | null;
    title_en?: string | null;
    description_ru?: string | null;
    description_ky?: string | null;
    description_en?: string | null;
    is_active: boolean;
    valid_from?: string | null;
    valid_to?: string | null;
    created_at: string;
    usage_count?: number;
    /** Stopped with the «Акции» section: future visits booked before that, which lose the discount if it is deleted. */
    promised_bookings?: number | null;
};

type TextField = 'title_ru' | 'title_ky' | 'title_en' | 'description_ru' | 'description_ky' | 'description_en';

type FormState = {
    promotion_type: SupportedPromotionType;
    /** The raw text of the N or percent input: validated, never replaced by a default (R2). */
    param: string;
    is_active: boolean;
    valid_from: string;
    valid_to: string;
} & Record<TextField, string>;

type FieldErrors = Partial<Record<'param' | 'title_ru' | 'dates' | 'text', string>>;

/** Only the two supported types can be created or edited (R1). */
const PROMOTION_TYPE_KEYS: Array<{ value: SupportedPromotionType; labelKey: string; descKey: string }> = [
    { value: 'free_after_n_visits', labelKey: 'branches.promotions.type.freeAfterNVisits', descKey: 'branches.promotions.type.freeAfterNVisitsDesc' },
    { value: 'first_visit_discount', labelKey: 'branches.promotions.type.firstVisitDiscount', descKey: 'branches.promotions.type.firstVisitDiscountDesc' },
];

const TEXT_FIELDS: Array<{ field: TextField; labelKey: string; multiline: boolean }> = [
    { field: 'title_ky', labelKey: 'branches.promotions.titleKy.label', multiline: false },
    { field: 'title_en', labelKey: 'branches.promotions.titleEn.label', multiline: false },
    { field: 'description_ru', labelKey: 'branches.promotions.descriptionRu.label', multiline: true },
    { field: 'description_ky', labelKey: 'branches.promotions.descriptionKy.label', multiline: true },
    { field: 'description_en', labelKey: 'branches.promotions.descriptionEn.label', multiline: true },
];

const emptyForm = (): FormState => ({
    promotion_type: 'free_after_n_visits', param: '', is_active: true, valid_from: '', valid_to: '',
    title_ru: '', title_ky: '', title_en: '', description_ru: '', description_ky: '', description_en: '',
});

type PlanState = { loading: boolean; denied: PlanUpgradeInfo | null };

export default function BranchPromotionsPanel({ branchId, bizSlug }: { branchId: string; bizSlug?: string }) {
    const { t, locale } = useLanguage();
    const bizId = useDashboardBizId();
    const activityInputId = useId();
    const toast = useToast();
    const [promotions, setPromotions] = useState<Promotion[]>([]);
    const [loading, setLoading] = useState(true);
    // FE-08: a failed load is an error with a retry, not the "no promotions yet" empty state.
    const [loadFailed, setLoadFailed] = useState(false);
    const [showForm, setShowForm] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    const [confirmDeactivateId, setConfirmDeactivateId] = useState<string | null>(null);
    const [upgrade, setUpgrade] = useState<PlanUpgradeInfo | null>(null);
    const [plan, setPlan] = useState<PlanState>({ loading: true, denied: null });
    const [formData, setFormData] = useState<FormState>(emptyForm);
    const [errors, setErrors] = useState<FieldErrors>({});
    const [saving, setSaving] = useState(false);

    const conditionTemplates = {
        freeAfterN: t('promotion.condition.freeAfterN', 'Каждый {n}-й визит в этом филиале — бесплатно'),
        firstVisit: t('promotion.condition.firstVisit', 'Скидка {percent}% на первый визит'),
    };

    const loadPromotions = useCallback(async () => {
        setLoading(true);
        try {
            const res = await fetch(`/api/dashboard/branches/${branchId}/promotions`);
            const data = await res.json();
            if (data.ok) {
                setPromotions(data.data?.promotions || []);
                setLoadFailed(false);
            } else {
                logError('BranchPromotions', 'Failed to load promotions', { error: data.error });
                setLoadFailed(true);
            }
        } catch (error) {
            logError('BranchPromotions', 'Failed to load promotions', error);
            setLoadFailed(true);
        } finally {
            setLoading(false);
        }
    }, [branchId]);

    // R10: the tariff is known before the form is filled (like the app). A failed read never blocks: the server
    // answers 403 plan_feature_required on save and the same dialog opens then.
    const loadPlan = useCallback(async () => {
        try {
            const res = await fetch('/api/dashboard/billing');
            const body = await res.json().catch(() => null);
            const overview = body?.ok ? body.data as {
                entitlements?: { launched?: boolean; features?: string[]; plan?: { code?: string } | null } | null;
                plans?: Array<{ code: string; features: string[] }>;
            } : null;
            const entitlements = overview?.entitlements;
            if (!entitlements?.launched || (entitlements.features ?? []).includes('promotions')) {
                setPlan({ loading: false, denied: null });
                return;
            }
            const requiredPlan = overview?.plans?.find((entry) => entry.features.includes('promotions'))?.code ?? null;
            setPlan({ loading: false, denied: { kind: 'feature', feature: 'promotions', requiredPlan, plan: entitlements.plan?.code ?? null } });
        } catch (error) {
            logError('BranchPromotions', 'Failed to read the plan', error);
            setPlan({ loading: false, denied: null });
        }
    }, []);

    useEffect(() => {
        void loadPromotions();
        void loadPlan();
    }, [loadPromotions, loadPlan]);

    /** True when the plan is known to lack promotions: shows the plan dialog instead of the action. */
    function planBlocks(): boolean {
        if (!plan.denied) return false;
        setUpgrade(plan.denied);
        return true;
    }

    function startEdit(promotion: Promotion) {
        if (!isSupportedPromotionType(promotion.promotion_type)) return;
        const params = promotion.params ?? {};
        const value = params[PROMOTION_PARAM_KEY[promotion.promotion_type]];
        setFormData({
            promotion_type: promotion.promotion_type,
            param: typeof value === 'number' ? String(value) : '',
            is_active: promotion.is_active,
            valid_from: promotion.valid_from || '',
            valid_to: promotion.valid_to || '',
            title_ru: promotion.title_ru ?? '',
            title_ky: promotion.title_ky ?? '',
            title_en: promotion.title_en ?? '',
            description_ru: promotion.description_ru ?? '',
            description_ky: promotion.description_ky ?? '',
            description_en: promotion.description_en ?? '',
        });
        setErrors({});
        setEditingId(promotion.id);
        setShowForm(true);
    }

    function startCreate() {
        if (planBlocks()) return;
        setFormData(emptyForm());
        setErrors({});
        setEditingId(null);
        setShowForm(true);
    }

    function cancelForm() {
        setShowForm(false);
        setEditingId(null);
        setErrors({});
    }

    /** Inline checks before submit, the same rules as the server (R2, R10). */
    function validate(form: FormState): { errors: FieldErrors; params: Record<string, number> | null } {
        const next: FieldErrors = {};
        const key = PROMOTION_PARAM_KEY[form.promotion_type];
        const raw = form.param.trim();
        const params = raw !== '' && /^-?\d+(\.\d+)?$/.test(raw) ? { [key]: Number(raw) } : { [key]: Number.NaN };
        const code = validatePromotionTypeParams(form.promotion_type, raw === '' ? {} : params);
        if (code === 'visit_count_invalid') next.param = t('branches.promotions.validation.visitCount', 'Количество визитов — целое число от 2 до 1000');
        if (code === 'discount_percent_invalid') next.param = t('branches.promotions.validation.discount', 'Процент скидки — целое число от 1 до 100');
        if (!form.title_ru.trim()) next.title_ru = t('branches.promotions.validation.titleRequired', 'Укажите название акции на русском');
        if (form.valid_from && form.valid_to && form.valid_from > form.valid_to) {
            next.dates = t('branches.promotions.validation.dates', 'Дата начала не может быть позже даты окончания');
        }
        const tooLong = (['title_ru', 'title_ky', 'title_en'] as const).some((field) => form[field].trim().length > 200)
            || (['description_ru', 'description_ky', 'description_en'] as const).some((field) => form[field].trim().length > 2000);
        if (tooLong) next.text = t('branches.promotions.validation.textTooLong', 'Название — до 200 символов, описание — до 2000');
        return { errors: next, params: code ? null : params };
    }

    async function savePromotion() {
        const checked = validate(formData);
        setErrors(checked.errors);
        if (Object.keys(checked.errors).length || !checked.params) return;
        // Switching on or a new promotion needs the plan; texts and dates of an existing one do not (R8).
        const current = editingId ? promotions.find((entry) => entry.id === editingId) : null;
        const needsPlan = !current || (formData.is_active && !current.is_active)
            || current.promotion_type !== formData.promotion_type
            || JSON.stringify(current.params ?? {}) !== JSON.stringify(checked.params);
        if (needsPlan && planBlocks()) return;

        setSaving(true);
        try {
            const url = editingId
                ? `/api/dashboard/branches/${branchId}/promotions/${editingId}`
                : `/api/dashboard/branches/${branchId}/promotions`;
            const res = await fetch(url, {
                method: editingId ? 'PATCH' : 'POST',
                headers: { 'Content-Type': 'application/json', ...bizHeaders(bizId) },
                body: JSON.stringify({
                    promotion_type: formData.promotion_type,
                    params: checked.params,
                    title_ru: formData.title_ru.trim(),
                    title_ky: formData.title_ky.trim() || null,
                    title_en: formData.title_en.trim() || null,
                    description_ru: formData.description_ru.trim() || null,
                    description_ky: formData.description_ky.trim() || null,
                    description_en: formData.description_en.trim() || null,
                    is_active: formData.is_active,
                    valid_from: formData.valid_from || null,
                    valid_to: formData.valid_to || null,
                }),
            });
            const data = await res.json();
            if (data.ok) {
                toast.showSuccess(editingId ? t('branches.promotions.save.success', 'Акция обновлена') : t('branches.promotions.create.success', 'Акция создана'));
                void loadPromotions();
                cancelForm();
            } else {
                const upgradeNeeded = planUpgradeFromPayload(data);
                if (upgradeNeeded) setUpgrade(upgradeNeeded);
                else toast.showError(promotionSaveErrorMessage(data, t));
            }
        } catch (error) {
            logError('BranchPromotions', 'Failed to save promotion', error);
            toast.showError(t('branches.promotions.error.save', 'Ошибка сохранения акции'));
        } finally {
            setSaving(false);
        }
    }

    async function deletePromotion(id: string) {
        try {
            const res = await fetch(`/api/dashboard/branches/${branchId}/promotions/${id}`, { method: 'DELETE', headers: bizHeaders(bizId) });
            const data = await res.json();
            if (data.ok) {
                setConfirmDeleteId(null);
                // A promotion clients already used is switched off instead of deleted (DB-14).
                toast.showSuccess(data.archived
                    ? t('branches.promotions.delete.archived', 'Акцией уже пользовались, поэтому она не удалена, а выключена: история скидок сохранена.')
                    : t('branches.promotions.delete.success', 'Акция удалена'));
                void loadPromotions();
            } else {
                toast.showError(typeof data.message === 'string' && data.message ? data.message : t('branches.promotions.error.delete', 'Ошибка удаления акции'));
            }
        } catch (error) {
            logError('BranchPromotions', 'Failed to delete promotion', error);
            toast.showError(t('branches.promotions.error.delete', 'Ошибка удаления акции'));
        }
    }

    async function setActive(id: string, active: boolean) {
        if (active && planBlocks()) return;
        try {
            const res = await fetch(`/api/dashboard/branches/${branchId}/promotions/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', ...bizHeaders(bizId) },
                body: JSON.stringify({ is_active: active }),
            });
            const data = await res.json();
            if (data.ok) {
                setConfirmDeactivateId(null);
                void loadPromotions();
                return;
            }
            const upgradeNeeded = planUpgradeFromPayload(data);
            if (upgradeNeeded) setUpgrade(upgradeNeeded);
            else toast.showError(promotionSaveErrorMessage(data, t, t('branches.promotions.error.update', 'Ошибка обновления акции')));
        } catch (error) {
            logError('BranchPromotions', 'Failed to toggle promotion', error);
            toast.showError(t('branches.promotions.error.update', 'Ошибка обновления акции'));
        }
    }

    const selectedTypeKey = PROMOTION_TYPE_KEYS.find((k) => k.value === formData.promotion_type);
    const changeWarning = t('promotion.changeWarning', 'Изменение коснётся будущих визитов; уже оплаченные визиты не меняются.');
    const formatDay = (day: string) => formatDate(day, locale);
    const promised = promotions.find((promotion) => promotion.id === confirmDeleteId)?.promised_bookings;
    const deleteMessage = [
        t('branches.promotions.delete.confirm', 'Удалить акцию?'),
        ...(promised === undefined || promised === 0 ? [] : [t('branches.promotions.delete.promised', 'Записавшиеся до выключения раздела «Акции» потеряют обещанную скидку.')]),
        ...(promised ? [t('branches.promotions.delete.promisedCount', 'Таких будущих записей в филиале: {count}.').replace('{count}', String(promised))] : []),
        changeWarning,
    ].join(' ');
    const deactivateMessage = [t('branches.promotions.deactivate.confirm', 'Выключить акцию? Клиенты перестанут её видеть.'), changeWarning].join(' ');
    const isVisitCount = formData.promotion_type === 'free_after_n_visits';

    return (
        <section className="overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-card)]">
            <div className="flex flex-col gap-5 border-b border-[var(--border-subtle)] px-5 py-5 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-[var(--border-default)] bg-[var(--surface-raised)] text-[var(--text-primary)]">
                        <svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M20 12v8H4v-8m16 0H4m16 0h1V8h-5.5M4 12H3V8h5.5M12 8v12m0-12H8.5a2.5 2.5 0 1 1 2.5-2.5V8Zm0 0h3.5A2.5 2.5 0 1 0 13 5.5V8Z" />
                        </svg>
                    </span>
                    <div className="min-w-0">
                        <h2 className="text-xl font-semibold text-[var(--text-primary)] sm:text-2xl">
                            {t('branches.promotions.title', 'Акции филиала')}
                        </h2>
                        <p className="mt-1 max-w-xl text-sm leading-6 text-[var(--text-muted)]">
                            {t('branches.promotions.subtitle', 'Управление акциями и специальными предложениями')}
                        </p>
                    </div>
                </div>
                <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row sm:items-center">
                    {!showForm && bizSlug && (
                        <a
                            href={`/b/${encodeURIComponent(bizSlug)}/promotions`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-10 items-center justify-center rounded-xl border border-[var(--border-default)] bg-[var(--surface-raised)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] transition hover:border-[var(--border-default)] hover:bg-[var(--surface-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                        >
                            <svg aria-hidden="true" className="mr-2 h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                            </svg>
                            {t('branches.promotions.viewAsClient', 'Посмотреть как клиент')}
                        </a>
                    )}
                    {!showForm && (
                        <Button
                            onClick={startCreate}
                            disabled={plan.loading}
                            className="min-h-10 justify-center rounded-xl px-4"
                            leadingIcon={(
                                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                                </svg>
                            )}
                        >
                            {plan.loading ? t('branches.promotions.planLoading', 'Проверяем тариф…') : t('branches.promotions.add', 'Добавить акцию')}
                        </Button>
                    )}
                </div>
            </div>

            <div className="space-y-6 p-5 sm:p-6">
            {showForm ? (
                <div className="space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-raised)] p-4 sm:p-5">
                    <h3 className="text-lg font-semibold text-[var(--text-primary)]">
                        {editingId ? t('branches.promotions.edit.title', 'Редактирование акции') : t('branches.promotions.create.title', 'Создание акции')}
                    </h3>
                    {editingId && (
                        <p role="note" className="rounded-lg border border-[var(--status-info-border)] bg-[var(--status-info-soft)] px-3 py-2 text-sm text-[var(--status-info-text)]">{changeWarning}</p>
                    )}

                    <div>
                        <label htmlFor={`${activityInputId}-type`} className="block text-sm font-medium text-[var(--text-secondary)] mb-1.5">
                            {t('branches.promotions.type.label', 'Тип акции *')}
                        </label>
                        <select
                            id={`${activityInputId}-type`}
                            className="w-full px-4 py-2.5 rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]"
                            value={formData.promotion_type}
                            onChange={(e) => {
                                // A type change needs the new type's own value: nothing is carried over or defaulted.
                                const newType = e.target.value as SupportedPromotionType;
                                setFormData((f) => ({ ...f, promotion_type: newType, param: '' }));
                                setErrors((current) => ({ ...current, param: undefined }));
                            }}
                        >
                            {PROMOTION_TYPE_KEYS.map((type) => (
                                <option key={type.value} value={type.value}>
                                    {t(type.labelKey, type.value)}
                                </option>
                            ))}
                        </select>
                        {selectedTypeKey && (
                            <p className="mt-1 text-xs text-[var(--text-muted)]">
                                {t(selectedTypeKey.descKey, '')}
                            </p>
                        )}
                    </div>

                    <Input
                        label={isVisitCount
                            ? t('branches.promotions.visitCount.label', 'Количество визитов (N)')
                            : t('branches.promotions.discountPercent.label', 'Процент скидки')}
                        type="number"
                        inputMode="numeric"
                        min={isVisitCount ? 2 : 1}
                        max={isVisitCount ? 1000 : 100}
                        step={1}
                        value={formData.param}
                        onChange={(e) => setFormData((f) => ({ ...f, param: e.target.value }))}
                        error={errors.param}
                        helperText={isVisitCount
                            ? t('branches.promotions.visitCount.help', 'Каждый N-й визит клиента в этом филиале бесплатный; N — целое число от 2 до 1000')
                            : t('branches.promotions.discountPercent.help', 'Целое число от 1 до 100')}
                    />

                    <Input
                        label={t('branches.promotions.titleRu.label', 'Название акции (русский) *')}
                        value={formData.title_ru}
                        maxLength={200}
                        onChange={(e) => setFormData((f) => ({ ...f, title_ru: e.target.value }))}
                        placeholder={t('branches.promotions.titleRu.placeholder', 'Например: Каждый 7-й визит бесплатно')}
                        error={errors.title_ru}
                    />

                    <p className="text-xs text-[var(--text-muted)]">{t('branches.promotions.optionalHint', 'Необязательно: если пусто, клиенты увидят русский вариант')}</p>
                    <div className="grid gap-4 sm:grid-cols-2">
                        {TEXT_FIELDS.map(({ field, labelKey, multiline }) => multiline ? (
                            <div key={field} className="sm:col-span-2">
                                <label htmlFor={`${activityInputId}-${field}`} className="block text-sm font-medium text-[var(--text-secondary)] mb-1.5">{t(labelKey)}</label>
                                <textarea
                                    id={`${activityInputId}-${field}`}
                                    rows={2}
                                    maxLength={2000}
                                    value={formData[field]}
                                    onChange={(e) => setFormData((f) => ({ ...f, [field]: e.target.value }))}
                                    className="w-full px-4 py-2.5 rounded-lg border border-[var(--border-default)] bg-[var(--surface-card)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--focus-ring)]"
                                />
                            </div>
                        ) : (
                            <Input
                                key={field}
                                label={t(labelKey)}
                                value={formData[field]}
                                maxLength={200}
                                onChange={(e) => setFormData((f) => ({ ...f, [field]: e.target.value }))}
                            />
                        ))}
                    </div>
                    {errors.text && <p role="alert" className="text-sm text-[var(--status-danger)]">{errors.text}</p>}

                    <div className="grid gap-4 sm:grid-cols-2">
                        <Input
                            label={t('branches.promotions.validFrom.label', 'Дата начала (опционально)')}
                            type="date"
                            value={formData.valid_from}
                            onChange={(e) => setFormData((f) => ({ ...f, valid_from: e.target.value }))}
                        />
                        <Input
                            label={t('branches.promotions.validTo.label', 'Дата окончания (опционально)')}
                            type="date"
                            value={formData.valid_to}
                            onChange={(e) => setFormData((f) => ({ ...f, valid_to: e.target.value }))}
                            error={errors.dates}
                        />
                    </div>

                    <div className="flex items-center gap-3 p-3 bg-[var(--surface-card)] rounded-lg border border-[var(--border-subtle)]">
                        <input
                            type="checkbox"
                            id={activityInputId}
                            checked={formData.is_active}
                            onChange={(e) => setFormData((f) => ({ ...f, is_active: e.target.checked }))}
                            className="w-5 h-5 text-[var(--accent-text)] focus:ring-[var(--focus-ring)] rounded border-[var(--border-default)]"
                        />
                        <label htmlFor={activityInputId} className="text-sm font-medium text-[var(--text-secondary)] cursor-pointer">
                            {t('branches.promotions.isActive.label', 'Активна (отображается клиентам)')}
                        </label>
                    </div>

                    <div className="flex gap-3">
                        <Button onClick={() => void savePromotion()} disabled={saving}>
                            {editingId ? t('branches.promotions.save', 'Сохранить') : t('branches.promotions.create', 'Создать')}
                        </Button>
                        <Button variant="secondary" onClick={cancelForm}>
                            {t('branches.promotions.cancel', 'Отмена')}
                        </Button>
                    </div>
                </div>
            ) : null}

            {!showForm && (loading ? (
                <div className="grid min-h-56 place-items-center rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-raised)]" aria-live="polite">
                    <div className="flex flex-col items-center gap-3 text-sm text-[var(--text-muted)]">
                        <span className="h-7 w-7 animate-spin rounded-full border-2 border-[var(--border-default)] border-t-[var(--border-default)]" aria-hidden="true" />
                        {t('branches.promotions.loading', 'Загрузка...')}
                    </div>
                </div>
            ) : loadFailed ? (
                <LoadFailedNotice
                    title={t('branches.promotions.error.load', 'Ошибка загрузки акций')}
                    onRetry={() => void loadPromotions()}
                />
            ) : promotions.length === 0 ? (
                <div className="relative grid min-h-64 place-items-center overflow-hidden rounded-2xl border border-dashed border-[var(--border-default)] bg-[var(--surface-card)] px-5 py-9 text-center">
                    <div aria-hidden="true" className="absolute -right-16 -top-16 h-44 w-44 rounded-full bg-[var(--surface-raised)] blur-3xl" />
                    <div className="relative mx-auto max-w-md">
                        <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-[var(--border-default)] bg-[var(--surface-raised)] text-[var(--text-primary)] shadow-lg">
                            <svg className="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
                                <path strokeLinecap="round" strokeLinejoin="round" d="m7 12 3 3 7-7M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" />
                            </svg>
                        </span>
                        <h3 className="mt-4 text-lg font-semibold text-[var(--text-primary)]">
                            {t('branches.promotions.emptyTitle')}
                        </h3>
                        <p className="mt-2 text-sm leading-6 text-[var(--text-muted)]">
                            {t('branches.promotions.emptyDescription')}
                        </p>
                        <Button
                            onClick={startCreate}
                            disabled={plan.loading}
                            className="mt-5 min-h-10 rounded-xl px-5"
                            leadingIcon={(
                                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                                </svg>
                            )}
                        >
                            {t('branches.promotions.emptyAction')}
                        </Button>
                    </div>
                </div>
            ) : (
                <div className="space-y-3">
                    {promotions.map((promotion) => {
                        const supported = isSupportedPromotionType(promotion.promotion_type);
                        const typeKey = PROMOTION_TYPE_KEYS.find((k) => k.value === promotion.promotion_type);
                        const condition = formatPromotionCondition(promotion, conditionTemplates);

                        return (
                            <div
                                key={promotion.id}
                                className={`p-3 sm:p-4 rounded-lg border ${
                                    promotion.is_active && supported
                                        ? 'bg-[var(--status-success-soft)] border-[var(--status-success-border)]'
                                        : 'bg-[var(--surface-raised)] border-[var(--border-subtle)]'
                                }`}
                            >
                                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 sm:gap-4">
                                    <div className="flex-1 space-y-2 min-w-0">
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <h4 className="font-semibold text-[var(--text-primary)] text-sm sm:text-base break-words flex-1 min-w-0 sm:truncate">{promotion.title_ru}</h4>
                                            <span
                                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium flex-shrink-0 ${
                                                    promotion.is_active
                                                        ? 'bg-[var(--status-success-soft)] text-[var(--status-success-text)]'
                                                        : 'bg-[var(--surface-raised)] text-[var(--text-primary)]'
                                                }`}
                                            >
                                                {promotion.is_active ? t('branches.promotions.status.active', 'Активна') : t('branches.promotions.status.inactive', 'Неактивна')}
                                            </span>
                                        </div>
                                        {typeKey && <p className="text-sm text-[var(--text-secondary)]">{t(typeKey.labelKey, promotion.promotion_type)}</p>}
                                        {condition && <p className="text-xs text-[var(--text-muted)]">{condition}</p>}
                                        {!supported && (
                                            <p role="note" className="text-xs text-[var(--status-warning-text)]">
                                                {t('branches.promotions.legacyType', 'Этот тип акции больше не применяется к визитам. Её можно выключить или удалить.')}
                                            </p>
                                        )}
                                        {(promotion.valid_from || promotion.valid_to) && (
                                            <p className="text-xs text-[var(--text-muted)]">
                                                {t('branches.promotions.validPeriod', 'Действует: {from} — {to}')
                                                    .replace('{from}', promotion.valid_from ? formatDay(promotion.valid_from) : t('branches.promotions.validPeriod.from', 'с начала'))
                                                    .replace('{to}', promotion.valid_to ? formatDay(promotion.valid_to) : t('branches.promotions.validPeriod.to', 'без ограничений'))}
                                            </p>
                                        )}
                                        {typeof promotion.usage_count === 'number' && (
                                            <div className="flex items-center gap-2 mt-2 pt-2 border-t border-[var(--border-subtle)]">
                                                <svg className="w-4 h-4 text-[var(--text-muted)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                                                </svg>
                                                <span className="text-xs text-[var(--text-secondary)]">
                                                    {t('branches.promotions.usageCount', 'Использовано: {count} раз').replace('{count}', String(promotion.usage_count))}
                                                </span>
                                            </div>
                                        )}
                                    </div>
                                    <div className="flex flex-wrap sm:flex-nowrap gap-2 sm:flex-col">
                                        {(promotion.is_active || supported) && (
                                            <button
                                                type="button"
                                                onClick={() => (promotion.is_active ? setConfirmDeactivateId(promotion.id) : void setActive(promotion.id, true))}
                                                className="flex-auto sm:flex-none px-3 py-2 text-xs font-medium bg-[var(--surface-card)] text-[var(--text-secondary)] border border-[var(--border-default)] rounded-lg hover:bg-[var(--surface-raised)] active:bg-[var(--surface-raised)] transition-all shadow-sm"
                                            >
                                                {promotion.is_active ? t('branches.promotions.deactivate', 'Деактив.') : t('branches.promotions.activate', 'Актив.')}
                                            </button>
                                        )}
                                        {supported && (
                                            <button
                                                type="button"
                                                onClick={() => startEdit(promotion)}
                                                className="flex-auto sm:flex-none px-3 py-2 text-xs font-medium bg-[var(--surface-card)] text-[var(--text-secondary)] border border-[var(--border-default)] rounded-lg hover:bg-[var(--surface-raised)] active:bg-[var(--surface-raised)] transition-all shadow-sm"
                                            >
                                                {t('branches.promotions.edit', 'Изменить')}
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            onClick={() => setConfirmDeleteId(promotion.id)}
                                            className="flex-auto sm:flex-none px-3 py-2 text-xs font-medium bg-[var(--status-danger-soft)] text-[var(--status-danger-text)] border border-[var(--status-danger-border)] rounded-lg hover:bg-[var(--status-danger-soft)] active:bg-[var(--status-danger-border)] transition-all shadow-sm"
                                        >
                                            {t('branches.promotions.delete', 'Удалить')}
                                        </button>
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            ))}
            </div>
            <ConfirmDialog
                open={confirmDeleteId !== null}
                onClose={() => setConfirmDeleteId(null)}
                onConfirm={() => confirmDeleteId && deletePromotion(confirmDeleteId)}
                title={t('branches.promotions.delete.title', 'Удалить акцию')}
                message={deleteMessage}
                confirmLabel={t('branches.promotions.delete.action', 'Удалить')}
                cancelLabel={t('common.cancel', 'Отмена')}
                confirmVariant="danger"
            />
            <ConfirmDialog
                open={confirmDeactivateId !== null}
                onClose={() => setConfirmDeactivateId(null)}
                onConfirm={() => confirmDeactivateId && setActive(confirmDeactivateId, false)}
                title={t('branches.promotions.deactivate.title', 'Выключить акцию')}
                message={deactivateMessage}
                confirmLabel={t('branches.promotions.deactivate', 'Деактивировать')}
                cancelLabel={t('common.cancel', 'Отмена')}
            />
            <ToastContainer toasts={toast.toasts} onRemove={toast.removeToast} />
            <PlanUpgradeDialog info={upgrade} onClose={() => setUpgrade(null)} />
        </section>
    );
}
