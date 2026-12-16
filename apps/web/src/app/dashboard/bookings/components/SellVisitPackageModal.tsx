'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useDashboardBizId, useDashboardSections } from '@/app/dashboard/components/DashboardBizContext';
import { PlanUpgradeNotice } from '@/components/billing/PlanUpgradeNotice';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { useToast } from '@/hooks/useToast';
import { planUpgradeFromPayload, type PlanUpgradeInfo } from '@/lib/billing/planUpgrade';
import { formatMoney } from '@/lib/finance/financeFormat';
import { bizHeaders } from '@/lib/requestedBusinessHeader';

type Plan = {
    id: string;
    name_ru: string;
    visit_count: number;
    validity_days: number;
    discount_type: string;
    discount_value: number;
    /** Sale price: a prepaid package; null: a club card. */
    price?: number | null;
    /** Null: every branch of the business. */
    branch_ids?: string[] | null;
    is_active: boolean;
};

type BranchOption = { id: string; name: string };

type SalePaymentMethod = 'cash' | 'card' | 'transfer';

type SellVisitPackageModalProps = {
    isOpen: boolean;
    onClose: () => void;
    clientId: string;
    clientName: string;
    /** The contact the desk found the client by: lets the server accept a client with no visit here yet. */
    clientPhone?: string | null;
    clientEmail?: string | null;
    onSuccess?: () => void;
};

export function SellVisitPackageModal({
    isOpen,
    onClose,
    clientId,
    clientName,
    clientPhone,
    clientEmail,
    onSuccess,
}: SellVisitPackageModalProps) {
    const { t, locale } = useLanguage();
    const bizId = useDashboardBizId();
    const toast = useToast();
    // The money of a prepaid package is counted in «Финансы»: while the section is off only discount cards are sold.
    const financeIsOff = useDashboardSections()?.finance === 'off';
    const [hiddenPrepaid, setHiddenPrepaid] = useState(false);
    const [plans, setPlans] = useState<Plan[]>([]);
    const [loading, setLoading] = useState(false);
    const [selling, setSelling] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [selectedPlanId, setSelectedPlanId] = useState<string>('');
    const [paymentMethod, setPaymentMethod] = useState<SalePaymentMethod>('cash');
    const [branches, setBranches] = useState<BranchOption[]>([]);
    const [branchId, setBranchId] = useState<string>('');
    const [upgrade, setUpgrade] = useState<PlanUpgradeInfo | null>(null);
    // One key per sale attempt (API-11): a retry after a lost answer cannot sell a second package.
    const saleKey = useRef<{ planId: string; key: string | null } | null>(null);

    const fetchPlans = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await fetch('/api/dashboard/visit-package-plans', { cache: 'no-store' });
            const json = await res.json();
            if (!json?.ok || !Array.isArray(json?.data?.plans)) {
                setPlans([]);
                setError(t('dashboard.visitPackages.loadError', 'Не удалось загрузить список пакетов'));
                return;
            }
            const activePlans = (json.data.plans as Plan[]).filter((plan) => plan.is_active && (!financeIsOff || plan.price == null));
            setHiddenPrepaid(financeIsOff && (json.data.plans as Plan[]).some((plan) => plan.is_active && plan.price != null));
            setPlans(activePlans);
            setSelectedPlanId(activePlans[0]?.id ?? '');
        } catch {
            setPlans([]);
            setError(t('dashboard.visitPackages.loadError', 'Не удалось загрузить список пакетов'));
        } finally {
            setLoading(false);
        }
    }, [t, financeIsOff]);

    const fetchBranches = useCallback(async () => {
        try {
            const res = await fetch('/api/dashboard/branches/list', { cache: 'no-store' });
            const json = await res.json();
            setBranches(json?.ok && Array.isArray(json.data) ? (json.data as BranchOption[]) : []);
        } catch {
            setBranches([]);
        }
    }, []);

    useEffect(() => {
        if (!isOpen) return;
        fetchPlans();
        fetchBranches();
        setBranchId('');
        setSelling(false);
        setError(null);
        setPaymentMethod('cash');
        saleKey.current = null;
    }, [isOpen, fetchPlans, fetchBranches]);

    const handleSubmit = async () => {
        if (!selectedPlanId) {
            toast.showError(t('dashboard.visitPackages.sell.selectPlan', 'Выберите пакет'));
            return;
        }
        setSelling(true);
        setError(null);
        setUpgrade(null);
        const plan = plans.find((item) => item.id === selectedPlanId);
        const branch = saleBranchId;
        if (branchOptions.length > 1 && !branch) {
            setError(t('ops.packages.sell.selectBranch', 'Выберите филиал продажи'));
            setSelling(false);
            return;
        }
        // A new key when the plan, the payment method or the branch changes: the server would replay the first sale otherwise.
        const attempt = `${selectedPlanId}:${paymentMethod}:${branch}`;
        if (saleKey.current?.planId !== attempt) {
            // Without crypto.randomUUID (very old browsers) the sale is sent without a key, as before.
            const key = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : null;
            saleKey.current = { planId: attempt, key };
        }
        const keyHeader: Record<string, string> = saleKey.current.key ? { 'Idempotency-Key': saleKey.current.key } : {};
        try {
            const res = await fetch(`/api/dashboard/clients/${clientId}/visit-packages`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...keyHeader, ...bizHeaders(bizId) },
                body: JSON.stringify({
                    plan_id: selectedPlanId,
                    ...(plan?.price != null ? { payment_method: paymentMethod } : {}),
                    ...(branch ? { branch_id: branch } : {}),
                    // The price the seller saw: a changed price is refused (409 PACKAGE_PRICE_CHANGED), not charged.
                    expected_price: plan?.price ?? null,
                    ...(clientPhone?.trim() ? { client_phone: clientPhone.trim() } : {}),
                    ...(clientEmail?.trim() ? { client_email: clientEmail.trim() } : {}),
                }),
            });
            const json = await res.json();
            const upgradeNeeded = planUpgradeFromPayload(json);
            if (upgradeNeeded) {
                setUpgrade(upgradeNeeded);
                setSelling(false);
                return;
            }
            if (!res.ok || !json?.ok) {
                // A refusal is final for this attempt: the next try is a new sale with a new key.
                saleKey.current = null;
                if (json?.details?.code === 'PACKAGE_PRICE_CHANGED') {
                    const price = typeof json.details.price === 'number' ? json.details.price : null;
                    await fetchPlans();
                    setSelectedPlanId(selectedPlanId);
                    setError(t('ops.packages.sell.priceChanged', 'Цена пакета изменилась: {price}. Проверьте и подтвердите продажу ещё раз.')
                        .replace('{price}', price != null ? formatMoney(price, locale, t) : '—'));
                    setSelling(false);
                    return;
                }
                const message = (json?.message ?? json?.error ?? `HTTP ${res.status}`) as string;
                setError(message);
                setSelling(false);
                return;
            }
            saleKey.current = null;
            toast.showSuccess(t('dashboard.visitPackages.sell.success', 'Пакет успешно продан'));
            onSuccess?.();
            onClose();
        } catch (e) {
            setError(e instanceof Error ? e.message : t('common.error', 'Ошибка'));
            setSelling(false);
        }
    };

    const selectedPlan = plans.find((plan) => plan.id === selectedPlanId);
    // The plan's branches (or every branch); with one option it is the branch, with more the seller picks.
    const branchOptions = selectedPlan?.branch_ids?.length
        ? branches.filter((branch) => selectedPlan.branch_ids?.includes(branch.id))
        : branches;
    const saleBranchId = branchOptions.length === 1 ? branchOptions[0].id : branchOptions.some((b) => b.id === branchId) ? branchId : '';
    const termLabel = {
        visits: t('dashboard.visitPackages.sell.visitsLabel', 'Визиты'),
        validityDays: t('dashboard.visitPackages.sell.validityDaysLabel', 'Срок (дней)'),
        discount: t('dashboard.visitPackages.sell.discountLabel', 'Скидка'),
        pricePerVisit: t('dashboard.visitPackages.sell.pricePerVisitLabel', 'Цена за визит'),
        price: t('dashboard.visitPackages.sell.priceLabel', 'Цена'),
    };
    // A priced plan is a prepayment: its price is the term; a priceless plan shows its discount.
    const planTerms = (plan: Plan) => [
        `${termLabel.visits}: ${plan.visit_count}`,
        `${termLabel.validityDays}: ${plan.validity_days}`,
        plan.price != null
            ? `${termLabel.price}: ${formatMoney(plan.price, locale, t)}`
            : plan.discount_type === 'percent'
                ? `${termLabel.discount}: ${plan.discount_value}%`
                : `${termLabel.pricePerVisit}: ${formatMoney(plan.discount_value, locale, t)}`,
    ].join(', ');
    const methods: { value: SalePaymentMethod; label: string }[] = [
        { value: 'cash', label: t('finance.payment.cash', 'Наличные') },
        { value: 'card', label: t('finance.payment.card', 'Карта') },
        { value: 'transfer', label: t('finance.payment.transfer', 'Перевод (Mbank, O!Dengi, QR)') },
    ];
    const clientLabel = t('dashboard.visitPackages.sell.clientLabel', 'Клиент');

    return (
        <Dialog
            open={isOpen}
            onClose={onClose}
            title={t('dashboard.visitPackages.sell.title', 'Продать пакет визитов')}
            description={`${clientLabel}: ${clientName}`}
            size="sm"
            footer={
                <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button type="button" variant="secondary" onClick={onClose}>
                        {t('dashboard.visitPackages.sell.cancel', 'Отмена')}
                    </Button>
                    <Button
                        type="button"
                        onClick={handleSubmit}
                        disabled={loading || selling || plans.length === 0}
                        isLoading={selling}
                    >
                        {selling
                            ? t('dashboard.visitPackages.sell.selling', 'Оформление...')
                            : t('dashboard.visitPackages.sell.confirm', 'Продать пакет')}
                    </Button>
                </div>
            }
        >
            <div className="space-y-4">
                {loading ? (
                    <p className="type-body text-[var(--text-secondary)]">
                        {t('dashboard.integrations.loading', 'Загрузка...')}
                    </p>
                ) : null}

                {error && !loading ? <AlertBanner variant="danger" message={error} /> : null}
                {upgrade ? <PlanUpgradeNotice info={upgrade} onClose={() => setUpgrade(null)} /> : null}

                {hiddenPrepaid && !loading ? <div data-testid="sell-package-finance-off"><AlertBanner variant="info" message={t('sections.financeSale')} compact /></div> : null}

                {!loading && plans.length === 0 && !error && !hiddenPrepaid ? (
                    <EmptyState
                        compact
                        title={t('dashboard.visitPackages.sell.noPlansTitle', 'Нет активных пакетов')}
                        description={t('dashboard.visitPackages.sell.noPlans', 'Нет активных типов пакетов. Создайте пакет в разделе «Пакеты визитовВ».')}
                    />
                ) : null}

                {!loading && plans.length > 0 ? (
                    <div className="space-y-3">
                        <label className="type-label block text-[var(--text-primary)]">
                            {t('dashboard.visitPackages.sell.choosePlan', 'Выберите тип пакета')}
                        </label>
                        <select
                            data-testid="sell-package-plan"
                            value={selectedPlanId}
                            onChange={(e) => setSelectedPlanId(e.target.value)}
                            className="min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-card)] px-4 py-3 text-sm text-[var(--text-primary)]"
                        >
                            {plans.map((plan) => (
                                <option key={plan.id} value={plan.id}>
                                    {plan.name_ru} — {planTerms(plan)}
                                </option>
                            ))}
                        </select>
                        {selectedPlan ? (
                            <p className="type-caption text-[var(--text-muted)]">
                                {selectedPlan.name_ru}: {planTerms(selectedPlan)}
                            </p>
                        ) : null}
                        {branchOptions.length > 1 ? (
                            <div className="space-y-2">
                                <label htmlFor="sell-package-branch" className="type-label block text-[var(--text-primary)]">
                                    {t('ops.packages.sell.branch', 'Филиал продажи')}
                                </label>
                                <select
                                    id="sell-package-branch"
                                    data-testid="sell-package-branch"
                                    value={saleBranchId}
                                    onChange={(e) => setBranchId(e.target.value)}
                                    required
                                    className="min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-card)] px-4 py-3 text-sm text-[var(--text-primary)]"
                                >
                                    <option value="">{t('ops.packages.sell.selectBranch', 'Выберите филиал продажи')}</option>
                                    {branchOptions.map((branch) => (
                                        <option key={branch.id} value={branch.id}>{branch.name}</option>
                                    ))}
                                </select>
                            </div>
                        ) : null}
                        {selectedPlan?.price != null ? (
                            <div className="space-y-2">
                                <label htmlFor="sell-package-payment" className="type-label block text-[var(--text-primary)]">
                                    {t('dashboard.visitPackages.sell.paymentMethod', 'Как оплатили')}
                                </label>
                                <select
                                    id="sell-package-payment"
                                    value={paymentMethod}
                                    onChange={(e) => setPaymentMethod(e.target.value as SalePaymentMethod)}
                                    className="min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-card)] px-4 py-3 text-sm text-[var(--text-primary)]"
                                >
                                    {methods.map((method) => (
                                        <option key={method.value} value={method.value}>{method.label}</option>
                                    ))}
                                </select>
                            </div>
                        ) : null}
                    </div>
                ) : null}
            </div>
        </Dialog>
    );
}

