'use client';

import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { PlanUpgradeDialog } from '@/components/billing/PlanUpgradeNotice';
import { Button } from '@/components/ui/Button';
import { ToastContainer } from '@/components/ui/Toast';
import { useToast } from '@/hooks/useToast';
import { planUpgradeFromPayload, type PlanUpgradeInfo } from '@/lib/billing/planUpgrade';
import { pagesChanged } from '@/lib/pagesChanged';

/** «Восстановить» of a hidden card: one tap, because nothing is lost by it. Over the limit of the plan the plan is offered. */
export function RestoreStaffButton({ id }: { id: string }) {
    const { t } = useLanguage();
    const toast = useToast();
    const [busy, setBusy] = useState(false);
    const [upgrade, setUpgrade] = useState<PlanUpgradeInfo | null>(null);

    async function restore() {
        setBusy(true);
        try {
            const response = await fetch(`/api/staff/${encodeURIComponent(id)}/restore`, { method: 'POST' });
            const json = await response.json().catch(() => ({}));
            const upgradeNeeded = planUpgradeFromPayload(json);
            if (upgradeNeeded) setUpgrade(upgradeNeeded);
            // `error` is a code; the sentence for the person is `message`.
            else if (!response.ok || !json.ok) toast.showError(json.message || t('staff.danger.restore.failed'));
            else pagesChanged();
        } catch {
            toast.showError(t('staff.danger.restore.failed'));
        } finally {
            setBusy(false);
        }
    }

    return (
        <>
            <Button type="button" variant="outline" size="sm" disabled={busy} isLoading={busy} onClick={() => void restore()}>{t('staff.actions.restore')}</Button>
            <ToastContainer toasts={toast.toasts} onRemove={toast.removeToast} />
            <PlanUpgradeDialog info={upgrade} onClose={() => setUpgrade(null)} />
        </>
    );
}
