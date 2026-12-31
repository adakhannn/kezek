'use client';

import { useCallback, useRef, useState } from 'react';

import { BillingHistory, CurrentPlanCard, OnlineStaffCard, OpenInvoiceCard, OverLimitBanner, PrelaunchUsage, UsageCard } from './components/BillingSections';
import { PlanChoiceFlow } from './components/PlanChoiceFlow';
import { planChangeKind } from './components/planChoice';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { CycleToggle, PlanCards } from '@/components/billing/PlanCards';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { PageHeader } from '@/components/ui/PageHeader';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { billingErrorMessage, billingRequest, billingSend } from '@/lib/billing/billingClient';
import type { BillingCatalogPlan, BillingCycle, BillingOverview } from '@/lib/billing/billingTypes';
import { bizHeaders } from '@/lib/requestedBusinessHeader';

type Flash = { variant: 'success' | 'danger' | 'info'; text: string };

/**
 * «Тариф и оплата» of the business dashboard (TARIFFS §9): before launch the catalog with «Тарифы
 * скоро»; after it the current plan, usage, open invoices with «Я оплатил», the plan comparison with
 * the choice flow and the history. Owners manage; managers see and report payments.
 */
export function BillingPageClient({ bizId, initial }: { bizId: string; initial: BillingOverview }) {
    const { t } = useLanguage();
    const [overview, setOverview] = useState(initial);
    const [cycle, setCycle] = useState<BillingCycle>(initial.entitlements?.subscription?.billing_cycle ?? 'month');
    const [choice, setChoice] = useState<string | null>(null);
    const [flash, setFlash] = useState<Flash | null>(null);
    const [busy, setBusy] = useState(false);
    const plansRef = useRef<HTMLElement | null>(null);

    const refresh = useCallback(async () => {
        const result = await billingRequest<BillingOverview>('/api/dashboard/billing', { headers: bizHeaders(bizId) });
        if (result.ok) setOverview(result.data);
        else setFlash({ variant: 'danger', text: billingErrorMessage(result, t) });
    }, [bizId, t]);

    async function command(url: string, body: unknown, success: string) {
        setBusy(true);
        setFlash(null);
        const result = await billingSend(url, body, 'POST', bizId);
        setBusy(false);
        if (!result.ok) {
            setFlash({ variant: 'danger', text: billingErrorMessage(result, t) });
            return;
        }
        setFlash({ variant: 'success', text: success });
        await refresh();
    }

    const header = (
        <PageHeader
            title={t('billing.title', 'Тариф и оплата')}
            description={t('billing.description', 'Тариф вашего бизнеса в Kelchi, лимиты, счета и оплаты.')}
        />
    );

    if (!overview.launched) {
        return (
            <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6 lg:p-8">
                {header}
                <Card variant="elevated" padding="lg" data-testid="billing-prelaunch">
                    <SectionHeader
                        title={t('billing.prelaunch.title', 'Тарифы скоро')}
                        description={t('billing.prelaunch.text', 'Сейчас всё бесплатно. Лимиты есть только у сообщений в WhatsApp и у ИИ-функций: за каждое платит Kelchi. Когда тарифы заработают, каждый бизнес получит 90 дней тарифа «Команда» бесплатно, а мы заранее предупредим.')}
                    />
                    <PrelaunchUsage overview={overview} />
                    <div className="mt-5 flex justify-end"><CycleToggle cycle={cycle} onChange={setCycle} /></div>
                    <div className="mt-4"><PlanCards plans={overview.plans} cycle={cycle} /></div>
                </Card>
            </main>
        );
    }

    const ent = overview.entitlements;
    const currentCode = ent?.plan?.code ?? null;
    const paidCode = ent?.subscription && (ent.subscription.status === 'active' || ent.subscription.status === 'past_due') ? ent.subscription.plan_code : null;
    const pendingInvoice = overview.open_invoices.some(invoice => invoice.has_pending_payment);

    function actionFor(plan: BillingCatalogPlan) {
        if (!overview.can_manage) return null;
        const kind = planChangeKind(overview.plans, overview.entitlements, plan.code);
        if (kind === 'free') {
            return paidCode ? (
                <p className="type-caption text-[var(--text-muted)]">{t('billing.plans.toFreeHint', 'Чтобы перейти на «Старт», отмените продление.')}</p>
            ) : null;
        }
        if (overview.entitlements?.subscription?.pending_plan_code === plan.code) {
            return <p className="type-caption text-[var(--text-muted)]">{t('billing.plans.pendingHint', 'Начнёт действовать со следующего периода.')}</p>;
        }
        const label = kind === 'renewal' ? t('billing.plans.renew', 'Продлить')
            : kind === 'downgrade' ? t('billing.plans.nextPeriod', 'Со следующего периода')
                : t('billing.plans.choose', 'Выбрать');
        return (
            <Button
                type="button"
                fullWidth
                variant={kind === 'downgrade' ? 'secondary' : 'primary'}
                disabled={busy || (pendingInvoice && kind !== 'downgrade')}
                onClick={() => { setFlash(null); setChoice(plan.code); }}
                data-testid={`choose-plan-${plan.code}`}
            >
                {label}
            </Button>
        );
    }

    return (
        <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6 lg:p-8">
            {header}
            {flash ? <AlertBanner variant={flash.variant} message={flash.text} onClose={() => setFlash(null)} closeLabel={t('common.close', 'Закрыть')} /> : null}
            {!overview.can_manage ? (
                <AlertBanner variant="info" compact message={t('billing.managerNote', 'Тариф выбирает и меняет владелец бизнеса. Вы можете смотреть счета и сообщать об оплате.')} />
            ) : null}
            <OverLimitBanner overview={overview} onUpgrade={() => plansRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })} />
            <OnlineStaffCard
                overview={overview}
                busy={busy}
                onSave={ids => void command('/api/dashboard/billing/online-staff', { staff_ids: ids }, t('billing.onlineStaff.saved', 'Сохранено: онлайн-запись у выбранных мастеров.'))}
            />

            <div className="grid gap-6 lg:grid-cols-2">
                <CurrentPlanCard
                    overview={overview}
                    busy={busy}
                    onRenewal={cancel => void command(
                        cancel ? '/api/dashboard/billing/cancel-renewal' : '/api/dashboard/billing/resume-renewal',
                        undefined,
                        cancel ? t('billing.current.cancelled', 'Продление отменено.') : t('billing.current.resumed', 'Продление возобновлено.'),
                    )}
                    onClearDowngrade={() => void command('/api/dashboard/billing/downgrade', { plan_code: null }, t('billing.current.downgradeCleared', 'Переход на другой тариф отменён.'))}
                />
                <UsageCard overview={overview} />
            </div>

            {overview.open_invoices.map(invoice => (
                <OpenInvoiceCard
                    key={invoice.id}
                    overview={overview}
                    invoice={invoice}
                    onReported={() => {
                        setFlash({ variant: 'success', text: t('billing.report.done', 'Спасибо! Оплата отправлена на проверку — ожидает подтверждения (до 1 рабочего дня).') });
                        void refresh();
                    }}
                />
            ))}

            <section ref={plansRef} className="space-y-4" data-testid="billing-plans">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                    <SectionHeader
                        title={t('billing.plans.title', 'Тарифы')}
                        description={t('billing.plans.description', 'Цены в сомах, налоги включены. Онлайн-запись есть на каждом тарифе.')}
                    />
                    <CycleToggle cycle={cycle} onChange={setCycle} />
                </div>
                {pendingInvoice && overview.can_manage ? (
                    <AlertBanner variant="info" compact message={t('billing.plans.pendingPayment', 'Пока оплата по счёту на проверке, другой тариф выбрать нельзя.')} />
                ) : null}
                <PlanCards plans={overview.plans} cycle={cycle} currentCode={currentCode} renderAction={actionFor} />
                <p className="type-caption text-[var(--text-secondary)]">{t('billing.plans.sectionsNote')}</p>
            </section>

            <BillingHistory overview={overview} />

            {choice ? (
                <PlanChoiceFlow
                    bizId={bizId}
                    overview={overview}
                    planCode={choice}
                    cycle={cycle}
                    onClose={() => setChoice(null)}
                    onChanged={refresh}
                    onDowngraded={message => { setChoice(null); setFlash({ variant: 'success', text: message }); }}
                />
            ) : null}
        </main>
    );
}
