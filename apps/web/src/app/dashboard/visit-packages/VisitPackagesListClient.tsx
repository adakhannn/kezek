'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useDashboardBizId, useDashboardSections } from '@/app/dashboard/components/DashboardBizContext';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ToastContainer } from '@/components/ui/Toast';
import { useToast } from '@/hooks/useToast';
import { formatMoney } from '@/lib/finance/financeFormat';
import { bizHeaders } from '@/lib/requestedBusinessHeader';

export type VisitPackagePlan = {
    id: string;
    biz_id: string;
    name_ru: string;
    name_ky: string | null;
    name_en: string | null;
    visit_count: number;
    validity_days: number;
    discount_type: 'percent' | 'fixed_price';
    discount_value: number;
    /** A price: prepaid; null: a club card. */
    price?: number | null;
    service_id: string | null;
    branch_ids: string[] | null;
    is_active: boolean;
    created_at: string;
    updated_at: string;
};

export default function VisitPackagesListClient() {
    const { t, locale } = useLanguage();
    const toast = useToast();
    const bizId = useDashboardBizId();
    const financeIsOff = useDashboardSections()?.finance === 'off';
    const [plans, setPlans] = useState<VisitPackagePlan[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [confirmPlanId, setConfirmPlanId] = useState<string | null>(null);

    const fetchPlans = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await fetch('/api/dashboard/visit-package-plans', {
                cache: 'no-store',
            });
            const json = await res.json();
            if (!json?.ok || !Array.isArray(json?.data?.plans)) {
                setError(
                    t(
                        'dashboard.visitPackages.loadError',
                        'Не удалось загрузить список пакетов',
                    ),
                );
                setPlans([]);
                return;
            }
            setPlans(json.data.plans);
        } catch {
            setError(
                t(
                    'dashboard.visitPackages.loadError',
                    'Не удалось загрузить список пакетов',
                ),
            );
            setPlans([]);
        } finally {
            setLoading(false);
        }
    }, [t]);

    useEffect(() => {
        fetchPlans();
    }, [fetchPlans]);

    const handleDeactivate = async (planId: string) => {
        try {
            const res = await fetch(`/api/dashboard/visit-package-plans/${planId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', ...bizHeaders(bizId) },
                body: JSON.stringify({ is_active: false }),
            });
            const json = await res.json();
            if (json?.ok) {
                setPlans((prev) =>
                    prev.map((p) => (p.id === planId ? { ...p, is_active: false } : p)),
                );
                setConfirmPlanId(null);
                toast.showSuccess(
                    t(
                        'dashboard.visitPackages.deactivateSuccess',
                        'Пакет деактивирован',
                    ),
                );
            } else {
                toast.showError(typeof json?.message === 'string' && json.message ? json.message :
                    t(
                        'dashboard.visitPackages.deactivateError',
                        'Не удалось деактивировать пакет',
                    ),
                );
            }
        } catch {
            toast.showError(
                t(
                    'dashboard.visitPackages.deactivateError',
                    'Не удалось деактивировать пакет',
                ),
            );
        }
    };

    const formatDiscount = (p: VisitPackagePlan) => {
        // One wording on the site and in the app: «Предоплата · цена» or «Клубная карта · 10%».
        if (p.price != null) return t('ops.packages.benefitPrepaid', 'Предоплата · {price}').replace('{price}', formatMoney(p.price, locale, t));
        if (p.discount_type === 'percent') return t('ops.packages.benefitPercent', 'Клубная карта · {value}%').replace('{value}', String(p.discount_value));
        return t('ops.packages.benefitVisitPrice', 'Клубная карта · цена за визит {price}').replace('{price}', formatMoney(p.discount_value, locale, t));
    };

    const formatBinding = (p: VisitPackagePlan) => {
        const parts: string[] = [];
        if (p.service_id) parts.push(t('dashboard.visitPackages.bindingService', 'услуга'));
        else parts.push(t('dashboard.visitPackages.bindingAnyService', 'любая услуга'));
        if (p.branch_ids && p.branch_ids.length > 0) {
            parts.push(t('dashboard.visitPackages.bindingBranches', '{count} фил.').replace('{count}', String(p.branch_ids.length)));
        } else {
            parts.push(t('dashboard.visitPackages.bindingAllBranches', 'все филиалы'));
        }
        return parts.join(', ');
    };

    return (
        <div className="space-y-4 px-3 py-4 sm:space-y-6 sm:px-4 sm:py-6 lg:px-8 lg:py-8">
            <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-lg dark:border-gray-800 dark:bg-gray-900 sm:rounded-2xl sm:p-6">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <div>
                        <h1 className="mb-1 text-2xl font-bold text-gray-900 dark:text-gray-100 sm:mb-2 sm:text-3xl">
                            {t('dashboard.visitPackages.title', 'Пакеты визитов')}
                        </h1>
                        <p className="text-sm text-gray-600 dark:text-gray-400 sm:text-base">
                            {t(
                                'dashboard.visitPackages.subtitle',
                                'Типы пакетов для продажи клиентам',
                            )}
                        </p>
                    </div>
                    <Link
                        href="/dashboard/visit-packages/new"
                        className="flex min-h-11 w-full items-center justify-center gap-2 md:min-h-0 rounded-lg bg-gradient-to-r from-indigo-600 to-pink-600 px-3 py-2 text-xs font-medium text-white shadow-md transition-all duration-200 hover:from-indigo-700 hover:to-pink-700 hover:shadow-lg sm:w-auto sm:px-4 sm:py-2.5 sm:text-sm"
                    >
                        <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth={2}
                                d="M12 4v16m8-8H4"
                            />
                        </svg>
                        {t('dashboard.visitPackages.create', 'Создать пакет')}
                    </Link>
                </div>
            </div>

            {financeIsOff && plans.some((plan) => plan.is_active && plan.price != null)
                ? <div data-testid="plans-finance-off"><AlertBanner variant="info" message={t('sections.financeSale')} compact /></div> : null}
            <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white p-3 shadow-lg dark:border-gray-800 dark:bg-gray-900 sm:rounded-2xl sm:p-4">
                {loading && (
                    <div className="py-8 text-center text-gray-500 dark:text-gray-400">
                        {t('dashboard.integrations.loading', 'Загрузка...')}
                    </div>
                )}
                {error && (
                    <div className="py-6 text-center text-red-600 dark:text-red-400" role="alert">
                        {error}
                    </div>
                )}
                {!loading && !error && plans.length === 0 && (
                    <p className="py-8 text-center text-gray-500 dark:text-gray-400">
                        {t(
                            'dashboard.visitPackages.empty',
                            'Нет типов пакетов. Создайте первый пакет.',
                        )}
                    </p>
                )}
                {!loading && !error && plans.length > 0 && (
                    <table className="stack-table w-full text-left text-sm">
                        <thead>
                            <tr className="border-b border-gray-200 dark:border-gray-700">
                                <th className="px-2 py-3 font-medium text-gray-700 dark:text-gray-300">
                                    {t('dashboard.visitPackages.name', 'Название')}
                                </th>
                                <th className="px-2 py-3 font-medium text-gray-700 dark:text-gray-300">
                                    {t('dashboard.visitPackages.visits', 'Визиты')}
                                </th>
                                <th className="px-2 py-3 font-medium text-gray-700 dark:text-gray-300">
                                    {t('dashboard.visitPackages.validityDays', 'Срок (дней)')}
                                </th>
                                <th className="px-2 py-3 font-medium text-gray-700 dark:text-gray-300">
                                    {t('dashboard.visitPackages.discount', 'Скидка')}
                                </th>
                                <th className="px-2 py-3 font-medium text-gray-700 dark:text-gray-300">
                                    {t('dashboard.visitPackages.binding', 'Привязка')}
                                </th>
                                <th className="px-2 py-3 font-medium text-gray-700 dark:text-gray-300">
                                    {t('dashboard.visitPackages.active', 'Статус')}
                                </th>
                                <th
                                    className="px-2 py-3 font-medium text-gray-700 dark:text-gray-300"
                                    aria-label={t('dashboard.visitPackages.actions', 'Действия')}
                                >
                                    {' '}
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {plans.map((plan) => (
                                <tr
                                    key={plan.id}
                                    className="border-b border-gray-100 hover:bg-gray-50 dark:border-gray-800 dark:hover:bg-gray-800/50"
                                >
                                    <td className="px-2 py-3 font-medium text-gray-900 dark:text-gray-100">
                                        {plan.name_ru}
                                    </td>
                                    <td data-label={t('dashboard.visitPackages.visits', 'Визиты')} className="px-2 py-3 text-gray-700 dark:text-gray-300">
                                        {plan.visit_count}
                                    </td>
                                    <td data-label={t('dashboard.visitPackages.validityDays', 'Срок (дней)')} className="px-2 py-3 text-gray-700 dark:text-gray-300">
                                        {plan.validity_days}
                                    </td>
                                    <td data-label={t('dashboard.visitPackages.discount', 'Скидка')} className="px-2 py-3 text-gray-700 dark:text-gray-300">
                                        {formatDiscount(plan)}
                                    </td>
                                    <td data-label={t('dashboard.visitPackages.binding', 'Привязка')} className="px-2 py-3 text-xs text-gray-600 dark:text-gray-400">
                                        {formatBinding(plan)}
                                    </td>
                                    <td className="px-2 py-3">
                                        <span
                                            className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
                                                plan.is_active
                                                    ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                                                    : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400'
                                            }`}
                                        >
                                            {plan.is_active
                                                ? t('dashboard.visitPackages.active', 'Активен')
                                                : t('dashboard.visitPackages.inactive', 'Неактивен')}
                                        </span>
                                    </td>
                                    <td data-full className="px-2 py-3">
                                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                                            <Link
                                                href={`/dashboard/visit-packages/${plan.id}`}
                                                className="inline-flex items-center text-sm font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                                            >
                                                {t('dashboard.visitPackages.edit', 'Изменить')}
                                            </Link>
                                            {plan.is_active && (
                                                <button
                                                    type="button"
                                                    onClick={() => setConfirmPlanId(plan.id)}
                                                    className="text-sm font-medium text-red-600 hover:underline dark:text-red-400"
                                                >
                                                    {t(
                                                        'dashboard.visitPackages.deactivate',
                                                        'Деактивировать',
                                                    )}
                                                </button>
                                            )}
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>

            <ConfirmDialog
                open={!!confirmPlanId}
                onClose={() => setConfirmPlanId(null)}
                onConfirm={() => {
                    if (confirmPlanId) {
                        void handleDeactivate(confirmPlanId);
                    }
                }}
                title={t('dashboard.visitPackages.deactivateTitle', 'Деактивировать пакет?')}
                message={t(
                    'ops.packages.form.deactivateConfirm',
                    'Снять тип пакета с продажи? Новые продажи будут недоступны, уже проданные пакеты продолжат действовать на своих условиях.',
                )}
                confirmLabel={t('dashboard.visitPackages.deactivate', 'Деактивировать')}
                cancelLabel={t('common.cancel', 'Отмена')}
                confirmVariant="danger"
            />
            <ToastContainer toasts={toast.toasts} onRemove={toast.removeToast} />
        </div>
    );
}

