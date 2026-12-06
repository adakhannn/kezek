'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { PlanUpgradeNotice } from '@/components/billing/PlanUpgradeNotice';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { useToast } from '@/hooks/useToast';
import { planUpgradeFromPayload, type PlanUpgradeInfo } from '@/lib/billing/planUpgrade';

type Plan = {
    id: string;
    name_ru: string;
    visit_count: number;
    validity_days: number;
    discount_type: string;
    discount_value: number;
    /** Sale price: a prepaid package; null: a discount card. */
    price?: number | null;
    is_active: boolean;
};

type SalePaymentMethod = 'cash' | 'card' | 'transfer';

type SellVisitPackageModalProps = {
    isOpen: boolean;
    onClose: () => void;
    clientId: string;
    clientName: string;
    onSuccess?: () => void;
};

export function SellVisitPackageModal({
    isOpen,
    onClose,
    clientId,
    clientName,
    onSuccess,
}: SellVisitPackageModalProps) {
    const { t } = useLanguage();
    const toast = useToast();
    const [plans, setPlans] = useState<Plan[]>([]);
    const [loading, setLoading] = useState(false);
    const [selling, setSelling] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [selectedPlanId, setSelectedPlanId] = useState<string>('');
    const [paymentMethod, setPaymentMethod] = useState<SalePaymentMethod>('cash');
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
            const activePlans = (json.data.plans as Plan[]).filter((plan) => plan.is_active);
            setPlans(activePlans);
            setSelectedPlanId(activePlans[0]?.id ?? '');
        } catch {
            setPlans([]);
            setError(t('dashboard.visitPackages.loadError', 'Не удалось загрузить список пакетов'));
        } finally {
            setLoading(false);
        }
    }, [t]);

    useEffect(() => {
        if (!isOpen) return;
        fetchPlans();
        setSelling(false);
        setError(null);
        setPaymentMethod('cash');
        saleKey.current = null;
    }, [isOpen, fetchPlans]);

    const handleSubmit = async () => {
        if (!selectedPlanId) {
            toast.showError(t('dashboard.visitPackages.sell.selectPlan', 'Выберите пакет'));
            return;
        }
        setSelling(true);
        setError(null);
        setUpgrade(null);
        // A new key when the plan or the payment method changes: the server would replay the first sale otherwise.
        const attempt = `${selectedPlanId}:${paymentMethod}`;
        if (saleKey.current?.planId !== attempt) {
            // Without crypto.randomUUID (very old browsers) the sale is sent without a key, as before.
            const key = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : null;
            saleKey.current = { planId: attempt, key };
        }
        const keyHeader: Record<string, string> = saleKey.current.key ? { 'Idempotency-Key': saleKey.current.key } : {};
        try {
            const res = await fetch(`/api/dashboard/clients/${clientId}/visit-packages`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...keyHeader },
                body: JSON.stringify(
                    plans.find((plan) => plan.id === selectedPlanId)?.price != null
                        ? { plan_id: selectedPlanId, payment_method: paymentMethod }
                        : { plan_id: selectedPlanId },
                ),
            });
            const json = await res.json();
            const upgradeNeeded = planUpgradeFromPayload(json);
            if (upgradeNeeded) {
                setUpgrade(upgradeNeeded);
                setSelling(false);
                return;
            }
            if (!res.ok || !json?.ok) {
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
            ? `${termLabel.price}: ${plan.price}`
            : plan.discount_type === 'percent'
                ? `${termLabel.discount}: ${plan.discount_value}%`
                : `${termLabel.pricePerVisit}: ${plan.discount_value}`,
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

                {!loading && plans.length === 0 && !error ? (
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

